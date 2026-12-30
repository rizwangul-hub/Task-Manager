import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { createClient } from 'redis';
import cookie from 'cookie';
import { verifyAccessToken } from '../utils/token.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { User, USER_ROLES } from '../models/user.model.js';
import { taskWatchers } from './access.service.js';

const MANAGERS = 'managers';

/** Live updates also reach members, who may not see phone numbers and addresses of others. */
const withoutPrivateDetails = (payload) => {
  const clean = (task) => ({
    ...task,
    ...(task.assignedContact?.fullName
      ? { assignedContact: { _id: task.assignedContact._id, fullName: task.assignedContact.fullName, isActive: task.assignedContact.isActive } }
      : {}),
    assignees: (task.assignees || []).map((person) => (person?.name ? { _id: person._id, name: person.name, role: person.role } : person))
  });
  if (payload.task) return { ...payload, task: clean(payload.task) };
  return payload.taskKey ? clean(payload) : payload;
};

let io = null;
let redisClients = [];

export const socketService = {
  /**
   * Initialize Socket.IO with HTTP server
   * @param {http.Server} httpServer
   */
  init: async (httpServer) => {
    io = new Server(httpServer, {
      cors: {
        origin: (origin, callback) => {
          if (!origin) return callback(null, true);
          if (env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
            return callback(null, true);
          }
          const allowed = env.NODE_ENV === 'production'
            ? env.FRONTEND_ORIGINS
            : [...env.FRONTEND_ORIGINS, 'http://127.0.0.1:5173', 'http://127.0.0.1:5174'];
          if (allowed.includes(origin) || /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.vercel\.app$/i.test(origin) || /^https?:\/\/([a-z0-9-]+\.)?(leabridgecycles\.co\.uk|pixxtech\.com)$/i.test(origin)) {
            return callback(null, true);
          }
          return callback(null, false);
        },
        credentials: true,
        methods: ['GET', 'POST']
      },
      pingTimeout: 30000,
      pingInterval: 25000
    });

    if (env.REDIS_URL) {
      const publisher = createClient({ url: env.REDIS_URL });
      const subscriber = publisher.duplicate();
      publisher.on('error', (error) => logger.error('Socket.IO Redis publisher error:', error));
      subscriber.on('error', (error) => logger.error('Socket.IO Redis subscriber error:', error));
      await Promise.all([publisher.connect(), subscriber.connect()]);
      io.adapter(createAdapter(publisher, subscriber));
      redisClients = [publisher, subscriber];
    } else if (env.NODE_ENV === 'production' && process.env.REQUIRE_REDIS === 'true') {
      throw new Error('REDIS_URL is required for production Socket.IO event delivery.');
    } else {
      logger.info('Socket.IO initialized with default in-memory adapter (single-instance).');
    }

    // Authentication middleware
    io.use(async (socket, next) => {
      try {
        let token = socket.handshake.auth?.token;

        // Fallback: extract token from Cookie header
        if (!token && socket.handshake.headers?.cookie) {
          const parsedCookies = cookie.parse(socket.handshake.headers.cookie);
          token = parsedCookies.access_token;
        }

        if (!token) {
          return next(new Error('Authentication required for socket connection.'));
        }

        const decoded = verifyAccessToken(token);
        if (!decoded || !decoded.id) {
          return next(new Error('Invalid or expired socket authentication token.'));
        }

        const user = await User.findById(decoded.id);
        if (!user || !user.isActive) {
          return next(new Error('Socket access is unavailable for this account.'));
        }

        socket.user = {
          _id: user._id,
          role: user.role,
          email: user.email
        };

        next();
      } catch (err) {
        logger.error('Socket authentication error:', err);
        next(new Error('Socket authentication could not be verified.'));
      }
    });

    io.on('connection', (socket) => {
      const userId = socket.user._id.toString();
      const userRoom = `user:${userId}`;

      // Automatically join isolated user room
      socket.join(userRoom);
      socket.join(userId);
      if (socket.user.role !== USER_ROLES.MEMBER) socket.join(MANAGERS);
      logger.info(`User connected to live socket: ${userId} (${socket.id})`);

      // Prevent unauthorized joining of other user rooms
      socket.on('join_room', (room) => {
        if (!room || typeof room !== 'string') return;
        if (room !== userRoom && room !== userId) {
          logger.warn(`User ${userId} attempted to join unauthorized room: ${room}`);
          return;
        }
        socket.join(room);
      });

      socket.on('disconnect', () => {
        logger.info(`User disconnected from socket: ${userId}`);
      });
    });

    return io;
  },

  /**
   * Get Socket.IO instance
   */
  getIO: () => io,

  close: async () => {
    io?.disconnectSockets(true);
    await Promise.all(redisClients.map((client) => client.quit()));
    redisClients = [];
  },

  /**
   * Emit new in-app notification to a specific user's private room
   * @param {string} userId
   * @param {Object} notification
   */
  emitNotification: (userId, notification) => {
    if (!io) return;
    try {
      const recipientId = userId.toString();
      io.to(`user:${recipientId}`).emit('notification:new', notification);
      io.to(recipientId).emit('new_notification', notification);
    } catch (err) {
      logger.error(`Failed to emit live notification to user ${userId}:`, err);
    }
  },

  emitUserEvent: (userId, eventName, payload) => {
    if (!io || !userId || !eventName) return;
    try {
      io.to(`user:${userId.toString()}`).emit(eventName, payload);
    } catch (err) {
      logger.error(`Failed to emit ${eventName} to user ${userId}:`, err);
    }
  },

  /** Tell everyone who can see a task: Admins, Managers and the people on the task or its board. */
  emitTask: async (task, eventName, payload = {}) => {
    if (!io || !task) return;
    try {
      const watchers = await taskWatchers(task);
      io.to([MANAGERS, ...watchers.map((id) => `user:${id}`)]).emit(eventName, withoutPrivateDetails(payload));
    } catch (err) {
      logger.error(`Failed to emit ${eventName}:`, err);
    }
  },

  /** End the open connections of a login that was turned off. */
  disconnectUser: (userId) => io?.in(`user:${userId}`).disconnectSockets(true),

  /** For Admins and Managers only: these messages hold WhatsApp texts and phone numbers. */
  broadcast: (eventName, payload) => {
    if (!io || !eventName) return;
    try {
      io.to(MANAGERS).emit(eventName, payload);
    } catch (err) {
      logger.error(`Failed to broadcast ${eventName}:`, err);
    }
  }
};

export default socketService;


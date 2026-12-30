import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { User } from '../models/user.model.js';
import { generateTokens, setAuthCookies, clearAuthCookies, verifyRefreshToken } from '../utils/token.js';
import { createPasswordLink, isSessionOutdated, RESET_TIME, usePasswordLink } from '../services/account.service.js';
import { emailService } from '../services/email.service.js';
import { logger } from '../utils/logger.js';
import { AppError } from '../middleware/errorHandler.js';

export const authController = {
  /** Authenticate any active workspace account. */
  login: async (req, res, next) => {
    if (mongoose.connection.readyState !== 1) {
      try {
        await connectDB();
      } catch {
        // handled below
      }
    }

    if (mongoose.connection.readyState !== 1) {
      return next(new AppError('Database service is currently unavailable. Please verify MongoDB connection.', 503));
    }

    const { email, password } = req.body || {};

    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
      return next(new AppError('Please provide both email and password.', 400));
    }

    try {
      const normalizedEmail = email.toLowerCase().trim();
      const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');

      if (!user) {
        return next(new AppError('Invalid email or password.', 401));
      }

      if (!user.isActive) {
        return next(new AppError('This account has been deactivated. Please contact your administrator.', 403));
      }

      const isMatch = await user.comparePassword(password);
      if (!isMatch) {
        return next(new AppError('Invalid email or password.', 401));
      }

      // Update last login timestamp
      user.lastLogin = new Date();
      await user.save();

      // Issue tokens and cookies
      const { accessToken, refreshToken } = generateTokens(user);
      setAuthCookies(res, accessToken, refreshToken);

      res.status(200).json({
        status: 'success',
        message: 'Authentication successful',
        data: {
          user: user.toJSON(),
          accessToken,
          refreshToken
        }
      });
    } catch (error) {
      next(error);
    }
  },

  /** Email a link to choose a new password. The answer never tells whether the address has an account. */
  requestPasswordLink: async (req, res, next) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase().trim() : '';
    if (!email) return next(new AppError('Write your email address.', 400));
    res.status(200).json({ status: 'success', message: 'If this address has a login, an email is on its way.' });
    try {
      const user = await User.findOne({ email, isActive: true });
      if (!user) return;
      const url = await createPasswordLink(user, RESET_TIME);
      await emailService.sendEmail({ to: user.email, ...emailService.templates.passwordLink({ name: user.name, url }) });
    } catch (error) {
      logger.error('Password email failed:', error);
    }
  },

  /** Choose a password with a link, and sign in. */
  setPassword: async (req, res, next) => {
    const { token, password } = req.body || {};
    if (typeof password !== 'string' || password.length < 8 || password.length > 72) {
      return next(new AppError('Choose a password of 8 to 72 characters.', 400));
    }
    try {
      const user = await usePasswordLink(token, password);
      if (!user) return next(new AppError('This link was already used or is too old. Ask for a new one.', 400));
      const { accessToken, refreshToken } = generateTokens(user);
      setAuthCookies(res, accessToken, refreshToken);
      res.status(200).json({ status: 'success', data: { user: user.toJSON(), accessToken, refreshToken } });
    } catch (error) {
      next(error);
    }
  },

  /**
   * User logout endpoint
   * POST /api/auth/logout
   */
  logout: async (req, res) => {
    clearAuthCookies(res);
    res.status(200).json({
      status: 'success',
      message: 'Logged out successfully.'
    });
  },

  /**
   * Refresh session access token
   * POST /api/auth/refresh
   */
  refresh: async (req, res, next) => {
    if (mongoose.connection.readyState !== 1) {
      try {
        await connectDB();
      } catch {
        // handled below
      }
    }

    if (mongoose.connection.readyState !== 1) {
      return next(new AppError('Database service is currently unavailable.', 503));
    }

    const refreshToken = req.cookies?.refresh_token || req.body?.refreshToken;

    if (!refreshToken) {
      return next(new AppError('Refresh token required.', 401));
    }

    const decoded = verifyRefreshToken(refreshToken);
    if (!decoded) {
      clearAuthCookies(res);
      return next(new AppError('Invalid or expired refresh token. Please log in again.', 401));
    }

    try {
      const user = await User.findById(decoded.id);
      if (!user || !user.isActive) {
        clearAuthCookies(res);
        return next(new AppError('User not found or account deactivated.', 401));
      }
      if (isSessionOutdated(user, decoded)) {
        clearAuthCookies(res);
        return next(new AppError('Your password was changed. Please log in again.', 401));
      }

      const { accessToken, refreshToken: newRefreshToken } = generateTokens(user);
      setAuthCookies(res, accessToken, newRefreshToken);

      res.status(200).json({
        status: 'success',
        data: {
          user: user.toJSON(),
          accessToken,
          refreshToken: newRefreshToken
        }
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Get current authenticated user session
   * GET /api/auth/me
   */
  getMe: async (req, res) => {
    res.status(200).json({
      status: 'success',
      data: {
        user: req.user.toJSON()
      }
    });
  }
};

export default authController;

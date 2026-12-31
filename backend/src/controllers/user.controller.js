import { User, USER_ROLES, normalizeUserRole, normalizeWhatsAppNumber } from '../models/user.model.js';
import { Contact } from '../models/contact.model.js';
import { createPasswordLink, INVITE_TIME } from '../services/account.service.js';
import { emailService } from '../services/email.service.js';
import { socketService } from '../services/socket.service.js';
import { AppError } from '../middleware/errorHandler.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The login an Admin wants to change. Their own is left out, so nobody locks themselves out. */
const findOtherLogin = async (req) => {
  if (!/^[a-f0-9]{24}$/i.test(req.params.id)) throw new AppError('Invalid user ID.', 400);
  if (req.user._id.toString() === req.params.id) throw new AppError('You cannot change your own login here.', 403);
  const user = await User.findById(req.params.id);
  if (!user) throw new AppError('User not found.', 404);
  return user;
};

export const userController = {
  /**
   * Admin only: change another person's email address or role, or turn their login on or off.
   * PATCH /api/users/:id/login
   */
  updateLogin: async (req, res, next) => {
    const { role, isActive } = req.body || {};
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : req.body?.email;
    const alertEmail = typeof req.body?.alertEmail === 'string' ? req.body.alertEmail.trim().toLowerCase() : req.body?.alertEmail;
    if (alertEmail !== undefined && alertEmail !== '' && !(typeof alertEmail === 'string' && EMAIL.test(alertEmail))) return next(new AppError('Enter a valid email address for alerts.', 400));
    if (email !== undefined && !(typeof email === 'string' && EMAIL.test(email))) return next(new AppError('Enter a valid email address.', 400));
    if (role !== undefined && !Object.values(USER_ROLES).includes(role)) return next(new AppError('Choose Member, Manager or Admin.', 400));
    if (isActive !== undefined && typeof isActive !== 'boolean') return next(new AppError('isActive must be true or false.', 400));
    try {
      const user = await findOtherLogin(req);
      const isNewEmail = email !== undefined && email !== user.email;
      if (isNewEmail && await User.exists({ email, _id: { $ne: user._id } })) {
        return next(new AppError('Another login already uses this email address.', 409));
      }
      const changes = {};
      if (isNewEmail) changes.email = email;
      if (alertEmail !== undefined) {
        const separate = alertEmail === (email ?? user.email) ? '' : alertEmail;
        if (separate !== (user.alertEmail || '')) changes.alertEmail = separate;
      }
      if (role !== undefined && role !== user.role) changes.role = role;
      if (isActive !== undefined && isActive !== user.isActive) changes.isActive = isActive;
      // An imported name becomes a real login once it is turned on
      if (changes.isActive && user.isImported) Object.assign(changes, { isImported: false, invitedAt: new Date() });
      if (!Object.keys(changes).length) return res.status(200).json({ status: 'success', data: { user: user.toJSON() } });

      // Whoever had the old address must not get in with it: open sessions and unused links end
      const mustSignInAgain = isNewEmail || changes.isActive === false;
      if (mustSignInAgain) changes.passwordChangedAt = new Date();
      const saved = await User.findOneAndUpdate(
        { _id: user._id },
        { $set: changes, ...(mustSignInAgain ? { $unset: { passwordTokenHash: 1, passwordTokenExpires: 1 } } : {}) },
        { new: true, runValidators: true }
      );
      // A contact with this login keeps the address where the alerts go
      if (isNewEmail || changes.alertEmail !== undefined) {
        await Contact.updateMany({ user: user._id }, { $set: { email: saved.alertEmail || saved.email } });
      }
      if (mustSignInAgain || changes.role) socketService.disconnectUser(user._id);
      res.status(200).json({ status: 'success', data: { user: saved.toJSON() } });
    } catch (error) {
      if (error.code === 11000) return next(new AppError('Another login already uses this email address.', 409));
      next(error);
    }
  },

  /**
   * Admin only: email someone a link to choose their password.
   * POST /api/users/:id/password-link
   */
  sendPasswordLink: async (req, res, next) => {
    try {
      const user = await findOtherLogin(req);
      if (!user.isActive) throw new AppError('Turn this login on first.', 400);
      const url = await createPasswordLink(user, INVITE_TIME);
      const template = user.lastLogin
        ? emailService.templates.passwordLink({ name: user.name, url, days: 7 })
        : emailService.templates.invitation({ name: user.name, inviterName: req.user.name, url });
      const result = await emailService.sendEmail({ to: user.email, ...template }).catch(() => null);
      if (!result?.success) throw new AppError('The email could not be sent. Try again later.', 502);
      res.status(200).json({ status: 'success', message: `Email sent to ${user.email}.` });
    } catch (error) {
      next(error);
    }
  },

  /**
   * List and search users with pagination and role filters
   * GET /api/users
   */
  getUsers: async (req, res, next) => {
    try {
      const query = {};
      if (req.user.role === USER_ROLES.MEMBER) {
        query._id = req.user._id;
      } else {
        const filters = [];
        if (req.query.status === 'active') filters.push({ isActive: true });
        if (req.query.status === 'inactive') filters.push({ isActive: false });

        if (typeof req.query.role === 'string') {
          const role = normalizeUserRole(req.query.role);
          if (Object.values(USER_ROLES).includes(role)) {
            const legacyRole = {
              [USER_ROLES.ADMIN]: 'ADMIN',
              [USER_ROLES.MANAGER]: 'MANAGER',
              [USER_ROLES.MEMBER]: 'EMPLOYEE'
            }[role];
            filters.push({ role: { $in: [role, legacyRole] } });
          }
        }

        if (typeof req.query.search === 'string' && req.query.search.trim()) {
          const search = req.query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          filters.push({
            $or: [
              { name: { $regex: search, $options: 'i' } },
              { email: { $regex: search, $options: 'i' } }
            ]
          });
        }
        if (filters.length) query.$and = filters;
      }

      const [users, total] = await Promise.all([
        User.find(query).sort({ name: 1 }).limit(100),
        User.countDocuments(query)
      ]);
      const userList = users.map((user) => user.toJSON());

      res.status(200).json({
        status: 'success',
        data: {
          users: userList,
          pagination: {
            page: 1,
            limit: 100,
            total,
            pages: Math.ceil(total / 100) || 1
          }
        }
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Get single user by ID
   * GET /api/users/:id
   */
  getUserById: async (req, res, next) => {
    try {
      const user = await User.findById(req.params.id);
      if (!user) {
        return next(new AppError('User not found.', 404));
      }
      if (req.user.role === USER_ROLES.MEMBER && user._id.toString() !== req.user._id.toString()) {
        return next(new AppError('Access forbidden: Members can only view their own user profile.', 403));
      }

      res.status(200).json({
        status: 'success',
        data: { user: user.toJSON() }
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Create a member account. Managers may only create Member roles.
   * POST /api/users
   */
  createUser: async (req, res, next) => {
    const body = req.body || {};
    const { name, email, password, phone, whatsappNumber, avatar } = body;
    const requestedRole = body.role || USER_ROLES.MEMBER;

    if (typeof name !== 'string' || !name.trim() ||
        typeof email !== 'string' || !email.trim() ||
        typeof password !== 'string' || !password) {
      return next(new AppError('Name, email, and password are required.', 400));
    }
    if ((phone !== undefined && typeof phone !== 'string') ||
        (whatsappNumber !== undefined && whatsappNumber !== null && typeof whatsappNumber !== 'string') ||
        (avatar !== undefined && typeof avatar !== 'string')) {
      return next(new AppError('Phone, WhatsApp number, and avatar values must be strings.', 400));
    }
    const normalizedWhatsAppNumber = normalizeWhatsAppNumber(whatsappNumber);
    if (normalizedWhatsAppNumber && !/^\d{10,15}$/.test(normalizedWhatsAppNumber)) {
      return next(new AppError('WhatsApp number must contain between 10 and 15 digits.', 400));
    }
    if (password.length < 8) {
      return next(new AppError('Password must be at least 8 characters long.', 400));
    }
    if (!Object.values(USER_ROLES).includes(requestedRole)) {
      return next(new AppError('A valid user role is required.', 400));
    }
    if (req.user.role === USER_ROLES.MANAGER && requestedRole !== USER_ROLES.MEMBER) {
      return next(new AppError('Managers can create Member accounts only.', 403));
    }

    try {
      const normalizedEmail = email.toLowerCase().trim();
      if (await User.exists({ email: normalizedEmail })) {
        return next(new AppError('Email address is already in use.', 409));
      }

      const user = await User.create({
        name: name.trim(),
        email: normalizedEmail,
        passwordHash: await User.hashPassword(password),
        role: requestedRole,
        phone: phone || '',
        whatsappNumber: normalizedWhatsAppNumber,
        avatar: avatar || ''
      });

      res.status(201).json({
        status: 'success',
        message: 'User account created successfully.',
        data: { user: user.toJSON() }
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Update user details (Self only, role changes disabled)
   * PUT /api/users/:id
   */
  updateUser: async (req, res, next) => {
    const { id } = req.params;
    const { name, email, phone, whatsappNumber, avatar } = req.body || {};

    try {
      const isSelf = req.user._id.toString() === id;
      const isManager = [USER_ROLES.ADMIN, USER_ROLES.MANAGER].includes(req.user.role);
      if (!isSelf && !isManager) {
        return next(new AppError('Access forbidden: You cannot modify other user accounts.', 403));
      }
      if (!isSelf && Object.keys(req.body || {}).some((field) => field !== 'whatsappNumber')) {
        return next(new AppError('Managers may only update another user’s WhatsApp number.', 403));
      }

      const user = await User.findById(id);
      if (!user) {
        return next(new AppError('User not found.', 404));
      }

      if (name !== undefined) {
        if (typeof name !== 'string' || !name.trim()) {
          return next(new AppError('Name must be a non-empty string.', 400));
        }
        user.name = name.trim();
      }
      if (phone !== undefined) {
        if (typeof phone !== 'string') return next(new AppError('Phone must be a string.', 400));
        user.phone = phone.trim();
      }
      if (whatsappNumber !== undefined) {
        if (whatsappNumber !== null && typeof whatsappNumber !== 'string') {
          return next(new AppError('WhatsApp number must be a string or null.', 400));
        }
        const normalizedWhatsAppNumber = normalizeWhatsAppNumber(whatsappNumber);
        if (normalizedWhatsAppNumber && !/^\d{10,15}$/.test(normalizedWhatsAppNumber)) {
          return next(new AppError('WhatsApp number must contain between 10 and 15 digits.', 400));
        }
        user.whatsappNumber = normalizedWhatsAppNumber;
      }
      if (avatar !== undefined) {
        if (typeof avatar !== 'string') return next(new AppError('Avatar must be a string.', 400));
        user.avatar = avatar.trim();
      }

      if (email !== undefined) {
        if (typeof email !== 'string' || !email.trim()) {
          return next(new AppError('Email must be a non-empty string.', 400));
        }
        const normalizedEmail = email.toLowerCase().trim();
        if (normalizedEmail !== user.email) {
          // Tasks are matched to people by email, so members cannot take over an address
          if (req.user.role === USER_ROLES.MEMBER) {
            return next(new AppError('Ask an administrator to change your email address.', 403));
          }
          const duplicate = await User.findOne({ email: normalizedEmail, _id: { $ne: user._id } });
          if (duplicate) {
            return next(new AppError('Email address is already in use by another account.', 409));
          }
          user.email = normalizedEmail;
        }
      }

      await user.save();

      res.status(200).json({
        status: 'success',
        message: 'User profile updated successfully.',
        data: { user: user.toJSON() }
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Activate or Deactivate user account - Disabled in single-user workspace
   * PATCH /api/users/:id/status
   */
  setUserStatus: async (req, res, next) => {
    return next(new AppError('Single-user private workspace: deactivating the workspace owner account is disabled.', 403));
  },

  /**
   * Reset user password (Workspace owner only)
   * POST /api/users/:id/reset-password
   */
  resetPassword: async (req, res, next) => {
    const { id } = req.params;
    const { currentPassword, newPassword } = req.body;

    if (req.user._id.toString() !== id) {
      return next(new AppError('Access forbidden: You can only change your own password.', 403));
    }

    if (!newPassword || newPassword.length < 8) {
      return next(new AppError('New password must be at least 8 characters long.', 400));
    }

    try {
      const user = await User.findById(id).select('+passwordHash');
      if (!user) {
        return next(new AppError('User not found.', 404));
      }

      if (typeof currentPassword !== 'string' || !await user.comparePassword(currentPassword)) {
        return next(new AppError('Your current password is not correct.', 400));
      }

      user.passwordHash = await User.hashPassword(newPassword);
      await user.save();

      res.status(200).json({
        status: 'success',
        message: 'Password successfully reset.'
      });
    } catch (error) {
      next(error);
    }
  }
};

export default userController;

import mongoose from 'mongoose';
import { Contact, normalizeContactWhatsAppNumber } from '../models/contact.model.js';
import { User, USER_ROLES } from '../models/user.model.js';
import { isManager } from '../services/access.service.js';
import { createPasswordLink, INVITE_TIME, unusablePassword } from '../services/account.service.js';
import { firstName } from '../services/loginMatch.service.js';
import { emailService } from '../services/email.service.js';
import { socketService } from '../services/socket.service.js';
import { AppError } from '../middleware/errorHandler.js';

const validateContactInput = (body, { partial = false } = {}) => {
  const input = body || {};
  const normalizedNumber = input.whatsappNumber === undefined
    ? undefined
    : normalizeContactWhatsAppNumber(input.whatsappNumber);

  if (!partial && (typeof input.fullName !== 'string' || !input.fullName.trim())) {
    return { error: 'Full name is required.' };
  }
  if (!partial && !normalizedNumber) {
    return { error: 'Enter a valid international WhatsApp number with 10–15 digits.' };
  }
  if (input.whatsappNumber !== undefined && !normalizedNumber) {
    return { error: 'Enter a valid international WhatsApp number with 10–15 digits.' };
  }
  if (input.email !== undefined && typeof input.email !== 'string') {
    return { error: 'Email address must be text.' };
  }
  if (input.jobTitle !== undefined && typeof input.jobTitle !== 'string') {
    return { error: 'Job title must be text.' };
  }
  if (input.notes !== undefined && typeof input.notes !== 'string') {
    return { error: 'Notes must be text.' };
  }
  if (input.isActive !== undefined && typeof input.isActive !== 'boolean') {
    return { error: 'Contact status must be active or inactive.' };
  }
  if (input.isBoss !== undefined && typeof input.isBoss !== 'boolean') {
    return { error: 'Boss setting must be on or off.' };
  }
  return { normalizedNumber };
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOGIN_FIELDS = 'email alertEmail role isActive lastLogin invitedAt';
const LOGIN_ROLES = [USER_ROLES.MEMBER, USER_ROLES.MANAGER];

const turnOffLogin = async (login) => {
  login.isActive = false;
  await login.save();
  socketService.disconnectUser(login._id);
};

export const contactController = {
  /**
   * Give a contact a login, or a new link to choose a password.
   * POST /api/contacts/:id/login
   */
  giveLogin: async (req, res, next) => {
    if (!mongoose.isValidObjectId(req.params.id)) return next(new AppError('Invalid contact ID.', 400));
    const { role = USER_ROLES.MEMBER, sendEmail, loginEmail = '' } = req.body || {};
    if (typeof loginEmail !== 'string' || (loginEmail.trim() && !EMAIL.test(loginEmail.trim()))) return next(new AppError('Enter a valid email address.', 400));
    if (!LOGIN_ROLES.includes(role)) return next(new AppError('Choose Member or Manager.', 400));
    try {
      const contact = await Contact.findById(req.params.id);
      if (!contact) return next(new AppError('Contact not found.', 404));
      if (!contact.isActive) return next(new AppError('Make this contact active first.', 400));
      // People sign in with their own address; the contact's address is where their alerts go
      const address = loginEmail.trim().toLowerCase() || contact.email;
      if (!contact.user && !address) return next(new AppError('Add an email address to this contact first.', 400));
      const alertEmail = contact.email && contact.email !== address ? contact.email : '';

      let user = contact.user ? await User.findById(contact.user) : await User.findOne({ email: address });
      // An imported name becomes a real login the first time it is given one
      const isNew = !user || (user.isImported && !contact.user);
      if (user && !contact.user && await Contact.exists({ user: user._id, _id: { $ne: contact._id } })) {
        return next(new AppError('This email address is the login of another contact.', 409));
      }
      if (user && !contact.user && firstName(user.name) !== firstName(contact.fullName) &&
        await Contact.exists({ email: address, _id: { $ne: contact._id } })) {
        return next(new AppError(`${user.name} signs in with this address. Enter ${contact.fullName}'s own address.`, 409));
      }
      user ??= await User.create({
        name: contact.fullName, email: address, alertEmail, passwordHash: await unusablePassword(), role, invitedAt: new Date()
      });
      if (user.isImported) {
        Object.assign(user, { isImported: false, isActive: true, role, invitedAt: new Date() });
        await user.save();
      }
      const wasLinked = Boolean(contact.user);
      if (!wasLinked) {
        if (alertEmail && !user.alertEmail && user.role !== USER_ROLES.ADMIN) {
          user.alertEmail = alertEmail;
          await user.save();
        }
        contact.user = user._id;
        contact.email ||= address;
        await contact.save();
      }

      let link = null;
      let emailed = false;
      // Someone who already had a login keeps their password; they only get linked
      if (isNew || wasLinked) {
        if (user.role === USER_ROLES.ADMIN) return next(new AppError('Admins choose a new password from the login page.', 403));
        if (!user.isActive) return next(new AppError('Turn this login on first.', 400));
        const isInvite = !user.lastLogin;
        link = await createPasswordLink(user, INVITE_TIME);
        if (sendEmail === true) {
          const template = isInvite
            ? emailService.templates.invitation({ name: user.name, inviterName: req.user.name, url: link })
            : emailService.templates.passwordLink({ name: user.name, url: link, days: 7 });
          emailed = await emailService.sendEmail({ to: user.email, ...template })
            .then((result) => Boolean(result?.success)).catch(() => false);
        }
      }
      await contact.populate('user', LOGIN_FIELDS);
      res.status(isNew ? 201 : 200).json({ status: 'success', data: { contact: contact.toJSON(), link, emailed } });
    } catch (error) {
      if (error.code === 11000) return next(new AppError('Another login already uses this email address.', 409));
      next(error);
    }
  },

  /**
   * Turn a login on or off, or change its role.
   * PATCH /api/contacts/:id/login
   */
  updateLogin: async (req, res, next) => {
    if (!mongoose.isValidObjectId(req.params.id)) return next(new AppError('Invalid contact ID.', 400));
    const { role, isActive } = req.body || {};
    if (role !== undefined && !LOGIN_ROLES.includes(role)) return next(new AppError('Choose Member or Manager.', 400));
    if (isActive !== undefined && typeof isActive !== 'boolean') return next(new AppError('isActive must be true or false.', 400));
    try {
      const contact = await Contact.findById(req.params.id);
      const user = contact?.user && await User.findById(contact.user);
      if (!user) return next(new AppError('This contact has no login.', 404));
      if (user.role === USER_ROLES.ADMIN || user._id.toString() === req.user._id.toString()) {
        return next(new AppError('An Admin login cannot be changed here.', 403));
      }
      if (isActive && !contact.isActive) return next(new AppError('Make this contact active first.', 400));
      const roleChanged = role !== undefined && role !== user.role;
      if (role !== undefined) user.role = role;
      if (isActive !== undefined) user.isActive = isActive;
      await user.save();
      // Live updates follow the role from the moment of connecting
      if (roleChanged || isActive === false) socketService.disconnectUser(user._id);
      await contact.populate('user', LOGIN_FIELDS);
      res.status(200).json({ status: 'success', data: { contact: contact.toJSON() } });
    } catch (error) {
      next(error);
    }
  },

  list: async (req, res, next) => {
    try {
      const query = {};
      if (req.query.status !== 'all') query.isActive = req.query.status === 'inactive' ? false : true;
      if (typeof req.query.search === 'string' && req.query.search.trim()) {
        const escaped = req.query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        query.$or = [
          { fullName: { $regex: escaped, $options: 'i' } },
          { whatsappNumber: { $regex: escaped, $options: 'i' } },
          { email: { $regex: escaped, $options: 'i' } }
        ];
      }
      if (!isManager(req.user)) {
        // Members only need names, to see who a task belongs to
        const names = await Contact.find({}).select('fullName jobTitle isActive').sort({ fullName: 1 }).limit(500).lean();
        return res.status(200).json({ status: 'success', data: { contacts: names } });
      }
      const contacts = await Contact.find(query).populate('user', LOGIN_FIELDS).sort({ fullName: 1 }).limit(500);
      res.status(200).json({ status: 'success', data: { contacts: contacts.map((contact) => contact.toJSON()) } });
    } catch (error) {
      next(error);
    }
  },

  create: async (req, res, next) => {
    const validated = validateContactInput(req.body);
    if (validated.error) return next(new AppError(validated.error, 400));
    try {
      const contact = await Contact.create({
        isBoss: req.body.isBoss,
        isActive: req.body.isActive,
        fullName: req.body.fullName.trim(),
        whatsappNumber: validated.normalizedNumber,
        email: req.body.email?.trim() || '',
        jobTitle: req.body.jobTitle?.trim() || '',
        notes: req.body.notes?.trim() || ''
      });
      res.status(201).json({ status: 'success', data: { contact: contact.toJSON() } });
    } catch (error) {
      if (error.code === 11000) return next(new AppError('A contact with this WhatsApp number already exists.', 409));
      next(error);
    }
  },

  update: async (req, res, next) => {
    if (!mongoose.isValidObjectId(req.params.id)) return next(new AppError('Invalid contact ID.', 400));
    const validated = validateContactInput(req.body, { partial: true });
    if (validated.error) return next(new AppError(validated.error, 400));
    try {
      const contact = await Contact.findById(req.params.id);
      if (!contact) return next(new AppError('Contact not found.', 404));
      const email = req.body.email?.trim().toLowerCase();
      const login = contact.user && await User.findById(contact.user);
      if (login && login.role !== USER_ROLES.ADMIN) {
        if (login.alertEmail) {
          // Alerts go to the address of the contact; the person signs in with another one
          if (email !== undefined && email !== login.alertEmail) {
            login.alertEmail = email === login.email ? '' : email;
            await login.save();
          }
        } else if (email !== undefined && email !== login.email) {
          // The person signs in with this address, so the two stay the same
          if (!email) return next(new AppError('This person signs in with this email address, so it cannot be empty.', 400));
          if (await User.exists({ email, _id: { $ne: login._id } })) return next(new AppError('Another login already uses this email address.', 409));
          login.email = email;
          await login.save();
        }
        if (req.body.isActive === false) await turnOffLogin(login);
      }
      for (const field of ['fullName', 'email', 'jobTitle', 'notes', 'isActive', 'isBoss']) {
        if (req.body[field] !== undefined) {
          contact[field] = typeof req.body[field] === 'string' ? req.body[field].trim() : req.body[field];
        }
      }
      if (validated.normalizedNumber !== undefined) contact.whatsappNumber = validated.normalizedNumber;
      await contact.save();
      await contact.populate('user', LOGIN_FIELDS);
      res.status(200).json({ status: 'success', data: { contact: contact.toJSON() } });
    } catch (error) {
      if (error.code === 11000) return next(new AppError('A contact with this WhatsApp number already exists.', 409));
      next(error);
    }
  },

  deactivate: async (req, res, next) => {
    if (!mongoose.isValidObjectId(req.params.id)) return next(new AppError('Invalid contact ID.', 400));
    try {
      const contact = await Contact.findByIdAndUpdate(
        req.params.id,
        { $set: { isActive: false } },
        { new: true, runValidators: true }
      );
      if (!contact) return next(new AppError('Contact not found.', 404));
      const login = contact.user && await User.findById(contact.user);
      if (login && login.role !== USER_ROLES.ADMIN) await turnOffLogin(login);
      res.status(200).json({ status: 'success', message: 'Contact deactivated.', data: { contact: contact.toJSON() } });
    } catch (error) {
      next(error);
    }
  }
};

export default contactController;

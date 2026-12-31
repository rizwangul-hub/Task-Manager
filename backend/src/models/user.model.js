import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

export const normalizeWhatsAppNumber = (value) => {
  if (typeof value !== 'string') return null;
  const digits = value.replace(/\D/g, '');
  return digits || null;
};

export const USER_ROLES = {
  ADMIN: 'Admin',
  MANAGER: 'Manager',
  MEMBER: 'Member'
};

Object.defineProperty(USER_ROLES, 'EMPLOYEE', {
  value: USER_ROLES.MEMBER,
  enumerable: false
});

const LEGACY_ROLES = {
  ADMIN: USER_ROLES.ADMIN,
  MANAGER: USER_ROLES.MANAGER,
  EMPLOYEE: USER_ROLES.MEMBER
};

export const normalizeUserRole = (role) => LEGACY_ROLES[role] || role;

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'User name is required'],
      trim: true,
      maxlength: [100, 'Name cannot exceed 100 characters']
    },
    email: {
      type: String,
      required: [true, 'User email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        'Please provide a valid email address'
      ]
    },
    // Where alerts go when that is not the sign-in address, such as a mailbox the team shares
    alertEmail: {
      type: String,
      default: '',
      lowercase: true,
      trim: true,
      match: [/^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Please provide a valid email address']
    },
    passwordHash: {
      type: String,
      required: [true, 'Password hash is required'],
      select: false // Exclude from queries by default
    },
    avatar: {
      type: String,
      default: '',
      trim: true
    },
    phone: {
      type: String,
      default: '',
      trim: true,
      maxlength: [32, 'Phone number cannot exceed 32 characters']
    },
    whatsappNumber: {
      type: String,
      default: null,
      set: normalizeWhatsAppNumber,
      validate: {
        validator: (value) => value == null || /^\d{10,15}$/.test(value),
        message: 'WhatsApp number must contain between 10 and 15 digits.'
      }
    },
    // Made by an import to keep someone's name on their work; switched off until they get a login
    isImported: { type: Boolean, default: false },
    role: {
      type: String,
      enum: {
        values: Object.values(USER_ROLES),
        message: '{VALUE} is not a valid role'
      },
      default: USER_ROLES.MEMBER
    },
    isActive: {
      type: Boolean,
      default: true
    },
    // A one-time link to choose a password; see account.service.js
    invitedAt: { type: Date, default: null },
    passwordTokenHash: { type: String, select: false },
    passwordTokenExpires: { type: Date, select: false },
    passwordChangedAt: { type: Date, default: null },
    lastLogin: {
      type: Date,
      default: null
    },
    notificationPreferences: {
      emailNotifications: { type: Boolean, default: true },
      taskAssigned: { type: Boolean, default: true },
      taskStatusChanged: { type: Boolean, default: true },
      taskDueDate: { type: Boolean, default: true },
      taskComments: { type: Boolean, default: true },
      mentions: { type: Boolean, default: true },
      overdueReminders: { type: Boolean, default: true },
      // No defaults here: unset means the standard choice, see alertPreferences.js
      email: {
        taskAssigned: Boolean,
        taskStatusChanged: Boolean,
        taskDueDate: Boolean,
        taskComments: Boolean,
        mentions: Boolean,
        overdueReminders: Boolean
      }
    }
  },
  {
    timestamps: true
  }
);

userSchema.pre('init', function (document) {
  document.role = normalizeUserRole(document.role);
});

userSchema.pre('save', function (next) {
  if (this.whatsappNumber) {
    this.whatsappNumber = this.whatsappNumber.replace(/[\s\-()]/g, '').replace(/\D/g, '') || null;
  }
  next();
});

// Indexes
userSchema.index({ role: 1 });
userSchema.index({ isActive: 1 });
userSchema.index({ passwordTokenHash: 1 }, { sparse: true });
userSchema.index({ phone: 1 }, { sparse: true });

/**
 * Compare plain text password with stored bcrypt hash
 */
userSchema.methods.comparePassword = async function (candidatePassword) {
  if (!this.passwordHash) {
    throw new Error('Password hash is missing on user model instance.');
  }
  return bcrypt.compare(candidatePassword, this.passwordHash);
};

/**
 * Static method to hash a raw password securely
 */
userSchema.statics.hashPassword = async function (rawPassword) {
  const salt = await bcrypt.genSalt(10);
  return bcrypt.hash(rawPassword, salt);
};

/**
 * Exclude sensitive fields when serializing user to JSON
 */
userSchema.methods.toJSON = function () {
  const user = this.toObject();
  delete user.passwordHash;
  delete user.passwordTokenHash;
  delete user.passwordTokenExpires;
  delete user.__v;
  return user;
};

export const User = mongoose.models.User || mongoose.model('User', userSchema);
export default User;

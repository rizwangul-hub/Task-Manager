import { createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';
import { User } from '../models/user.model.js';

const HOUR = 60 * 60 * 1000;
export const INVITE_TIME = 7 * 24 * HOUR;
export const RESET_TIME = HOUR;
const hashOf = (token) => createHash('sha256').update(token).digest('hex');

/** A new account has a password nobody knows until its owner chooses one. */
export const unusablePassword = () => User.hashPassword(randomBytes(32).toString('hex'));

/**
 * A one-time link to choose a password. Only its hash is saved, and a new link replaces the old one.
 * The secret comes after "#", so browsers do not send it to servers or put it in their logs.
 */
export const createPasswordLink = async (user, lifetime) => {
  const token = randomBytes(32).toString('hex');
  await User.updateOne({ _id: user._id }, { $set: { passwordTokenHash: hashOf(token), passwordTokenExpires: new Date(Date.now() + lifetime) } });
  return `${env.FRONTEND_URL}/set-password#${token}`;
};

/** Uses up the link and saves the password; null when the link is wrong, used or too old. */
export const usePasswordLink = async (token, password) => {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
  return User.findOneAndUpdate(
    { passwordTokenHash: hashOf(token), passwordTokenExpires: { $gt: new Date() }, isActive: true },
    {
      $set: { passwordHash: await User.hashPassword(password), passwordChangedAt: new Date(), lastLogin: new Date() },
      $unset: { passwordTokenHash: 1, passwordTokenExpires: 1 }
    },
    { new: true }
  );
};

/** Sessions from before the last password link stop working. Tokens count in whole seconds. */
export const isSessionOutdated = (user, decoded) =>
  Boolean(user.passwordChangedAt && decoded.iat && decoded.iat < Math.floor(user.passwordChangedAt.getTime() / 1000));

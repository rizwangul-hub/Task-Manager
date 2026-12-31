import { User } from '../models/user.model.js';

/**
 * Each login has its own sign-in address, but the alerts of several people may go to one shared
 * mailbox (`alertEmail`). A shared address alone does not say who is meant, so the first name does.
 */
const lower = (value) => value?.trim().toLowerCase() || '';
export const firstName = (name) => lower(name).split(/\s+/)[0];

/** Where the alerts of a login go. Links to choose a password always go to the sign-in address. */
export const alertAddress = (user) => lower(user?.alertEmail || user?.email);

/** The login that belongs to this name and address, or null when that is not clear. */
const pickLogin = ({ name, email }, logins) => {
  const address = lower(email);
  if (!address) return null;
  const here = logins.filter((login) => [lower(login.email), lower(login.alertEmail)].includes(address));
  const named = here.filter((login) => firstName(login.name) === firstName(name));
  if (named.length === 1) return named[0];
  return here.length === 1 && lower(here[0].email) === address ? here[0] : null;
};

/** The login of a contact: the linked one, or else the one that fits their address and name. */
export const loginForContact = (contact, logins) => {
  if (!contact) return null;
  if (contact.user) return logins.find((login) => String(login._id) === String(contact.user._id || contact.user)) || null;
  return pickLogin({ name: contact.fullName, email: contact.email }, logins);
};

/** Every login that signs in with one of these addresses or gets its alerts there. */
export const loginsAt = (...emails) => {
  const addresses = emails.map(lower).filter(Boolean);
  return User.find({ $or: [{ email: { $in: addresses } }, { alertEmail: { $in: addresses } }] })
    .select('name email alertEmail').limit(50).lean();
};

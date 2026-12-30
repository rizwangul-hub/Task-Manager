import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { userController } from '../src/controllers/user.controller.js';
import { Contact } from '../src/models/contact.model.js';
import { User } from '../src/models/user.model.js';
import userRoutes from '../src/routes/user.routes.js';
import { emailService } from '../src/services/email.service.js';
import { socketService } from '../src/services/socket.service.js';

const id = () => new mongoose.Types.ObjectId();
const admin = { _id: id(), name: 'Boss', role: 'Admin' };
const setup = (t, fields) => {
  const state = { user: new User({ name: 'Fahad', email: 'old@a.co', passwordHash: 'x', role: 'Member', ...fields }), updates: [], contacts: [], out: 0, taken: false };
  t.mock.method(User, 'findById', async (key) => (String(key) === String(state.user._id) ? state.user : null));
  t.mock.method(User, 'exists', async () => state.taken);
  t.mock.method(User, 'findOneAndUpdate', async (where, change) => { state.updates.push(change); state.user.set(change.$set); return state.user; });
  t.mock.method(User, 'updateOne', async () => {});
  t.mock.method(Contact, 'updateMany', async (where, change) => state.contacts.push([String(where.user), change.$set.email]));
  t.mock.method(socketService, 'disconnectUser', () => { state.out += 1; });
  return state;
};
const call = (handler, user, body, by = admin) => new Promise((resolve, reject) => {
  handler({ params: { id: String(user._id) }, body, user: by }, { status() { return this; }, json: resolve }, reject);
});

test('an Admin changes an email address, which ends old sessions and links', async (t) => {
  const state = setup(t);
  const { data } = await call(userController.updateLogin, state.user, { email: ' New@A.co ', role: 'Member', isActive: true });
  assert.equal(data.user.email, 'new@a.co');
  assert.ok(state.updates[0].$set.passwordChangedAt instanceof Date);
  assert.deepEqual(state.updates[0].$unset, { passwordTokenHash: 1, passwordTokenExpires: 1 });
  assert.deepEqual(state.contacts, [[String(state.user._id), 'new@a.co']]);
  assert.equal(state.out, 1);
  assert.equal(data.user.passwordHash, undefined);

  await call(userController.updateLogin, state.user, { email: 'new@a.co', role: 'Member', isActive: true });
  assert.equal(state.updates.length, 1);
  state.taken = true;
  await assert.rejects(call(userController.updateLogin, state.user, { email: 'boss@a.co' }), { statusCode: 409 });
  for (const bad of [{ email: 'nope' }, { email: '' }, { email: { $ne: 1 } }, { role: 'Owner' }, { isActive: 'yes' }]) {
    await assert.rejects(call(userController.updateLogin, state.user, bad), { statusCode: 400 });
  }
  await assert.rejects(call(userController.updateLogin, admin, { isActive: false }), { statusCode: 403 });
});

test('an imported person becomes a real login, and gets a link only while it is on', async (t) => {
  const state = setup(t, { isImported: true, isActive: false });
  let works = false;
  const send = t.mock.method(emailService, 'sendEmail', async () => ({ success: works }));
  await assert.rejects(call(userController.sendPasswordLink, state.user), /Turn this login on/);
  await call(userController.updateLogin, state.user, { isActive: true, role: 'Manager' });
  assert.deepEqual([state.user.isActive, state.user.isImported, state.user.role], [true, false, 'Manager']);
  assert.equal(state.updates[0].$unset, undefined);
  await assert.rejects(call(userController.sendPasswordLink, state.user), { statusCode: 502 });
  works = true;
  const answer = await call(userController.sendPasswordLink, state.user);
  assert.equal(answer.message, 'Email sent to old@a.co.');
  assert.equal(send.mock.calls[1].arguments[0].to, 'old@a.co');
  assert.doesNotMatch(JSON.stringify(answer), /set-password/);
});

test('only Admins reach the login routes', () => {
  for (const path of ['/:id/login', '/:id/password-link']) {
    const [check] = userRoutes.stack.find((layer) => layer.route?.path === path).route.stack;
    for (const [role, allowed] of [['Admin', true], ['Manager', false], ['Member', false]]) {
      let error;
      check.handle({ user: { role } }, {}, (problem) => { error = problem; });
      assert.equal(!error, allowed);
    }
  }
});

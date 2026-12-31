import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { decideAutoCreation, matchEmployee } from '../src/services/employeeMatching.service.js';
import { extractTaskFromWhatsAppMessage } from '../src/services/aiTaskExtraction.service.js';
import { createTaskAssignmentEmailService } from '../src/services/taskAssignmentEmail.service.js';
import { taskAssignmentEmailService } from '../src/services/taskAssignmentEmail.service.js';
import { taskAssignmentNotificationService } from '../src/services/taskAssignmentNotification.service.js';
import { notificationService } from '../src/services/notification.service.js';
import { emailService } from '../src/services/email.service.js';
import { createWhatsAppService } from '../src/services/whatsappService.js';
import { maybeAutoCreateTask } from '../src/services/whatsappTask.service.js';
import { taskController } from '../src/controllers/task.controller.js';
import { Contact } from '../src/models/contact.model.js';
import { MonitoredGroup } from '../src/models/monitoredGroup.model.js';
import { Task } from '../src/models/task.model.js';
import { TaskDraft } from '../src/models/taskDraft.model.js';
import { TaskEvent } from '../src/models/taskEvent.model.js';
import { User } from '../src/models/user.model.js';

const id = () => new mongoose.Types.ObjectId();
const quiet = { info() {}, warn() {}, error() {}, debug() {} };
const fahad = { _id: id(), fullName: 'Fahad Rasheed', email: 'fahad@pixx.test-mail.com', whatsappNumber: '+923001112223', jobTitle: 'Developer' };
const aliRaza = { _id: id(), fullName: 'Ali Raza', email: 'ali@pixx.test-mail.com', whatsappNumber: '+923001112224' };
const aliKhan = { _id: id(), fullName: 'Ali Khan', whatsappNumber: '+923001112225' };
const boss = { _id: id(), fullName: 'Kamran Boss', isBoss: true, whatsappNumber: '+447880716972' };
const employees = [fahad, aliRaza, aliKhan, boss];
const good = { isTask: true, title: 'Prepare report', assigneeMention: 'Fahad', assigneeContactId: fahad._id, confidence: 0.95, missingInformation: [] };
const base = {
  isGroup: true, group: { autoCreateTasks: true }, boss, provider: 'gemini',
  extraction: good, employees, messageText: 'Fahad bhai report ready kar dein'
};

test('a clear boss message naming one employee is created automatically', () => {
  const decision = decideAutoCreation(base);
  assert.equal(decision.create, true);
  assert.equal(decision.contact, fahad);
});

test('every unsafe case is kept for review with a reason', () => {
  const cases = {
    'switched off globally': { enabled: false },
    'direct message': { isGroup: false },
    'group not opted in': { group: { autoCreateTasks: false } },
    'group unknown': { group: null },
    'sender not a boss': { boss: null },
    'AI fallback used': { provider: 'heuristic' },
    'low confidence': { extraction: { ...good, confidence: 0.79 } },
    'confidence missing': { extraction: { ...good, confidence: undefined } },
    'missing information': { extraction: { ...good, missingInformation: ['Which report?'] } },
    'nobody named': { extraction: { ...good, assigneeMention: '', assigneeName: '' } },
    'unknown person': { extraction: { ...good, assigneeMention: 'Usman' }, messageText: 'Usman report' },
    'AI chose someone else': { extraction: { ...good, assigneeContactId: aliRaza._id } },
    'name not in message': { messageText: 'please get the report ready' },
    'assigned to the sender': { extraction: { ...good, assigneeMention: 'Kamran', assigneeContactId: boss._id }, messageText: 'Kamran report' }
  };
  for (const [name, change] of Object.entries(cases)) {
    const decision = decideAutoCreation({ ...base, ...change });
    assert.equal(decision.create, false, name);
    assert.ok(decision.reason, name);
  }
});

test('a shared first name is never guessed, even when the AI picks one', () => {
  const ambiguous = matchEmployee({ assigneeMention: 'Ali', assigneeName: 'Ali Raza', assigneeContactId: aliRaza._id }, employees);
  assert.equal(ambiguous.contact, null);
  assert.match(ambiguous.reason, /more than one/);
  assert.equal(matchEmployee({ assigneeMention: 'Ali Raza' }, employees).contact, aliRaza);
  // A contact saved as just "Ali" does not beat "Ali Raza".
  assert.equal(matchEmployee({ assigneeMention: 'Ali' }, [{ _id: id(), fullName: 'Ali' }, aliRaza]).contact, null);
});

test('one message yields several tasks and phone numbers are not sent to the AI', async () => {
  const saved = { key: process.env.GEMINI_API_KEY, provider: process.env.AI_PROVIDER, url: process.env.GEMINI_API_URL };
  process.env.GEMINI_API_KEY = 'test-key';
  process.env.AI_PROVIDER = 'gemini';
  delete process.env.GEMINI_API_URL;
  let sent = '';
  const fetchMock = mock.method(globalThis, 'fetch', async (_url, options) => {
    sent = options.body;
    return {
      status: 200, ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify({
        ...good,
        additionalTasks: [
          { title: 'Update rota', assigneeMention: 'Ali Raza', assigneeContactId: String(aliRaza._id) },
          { title: '', assigneeMention: 'Nobody' },
          { title: 'Invented person', assigneeContactId: String(id()) }
        ]
      }) }] } }] })
    };
  });
  try {
    const result = await extractTaskFromWhatsAppMessage('Fahad report, Ali Raza rota', {
      senderName: 'Kamran', providedProjects: [], providedEmployees: employees
    });
    assert.equal(result.extraction.assigneeMention, 'Fahad');
    assert.deepEqual(result.additionalExtractions.map((item) => item.title), ['Update rota', 'Invented person']);
    assert.equal(String(result.additionalExtractions[0].assigneeContactId), String(aliRaza._id));
    assert.equal(result.additionalExtractions[1].assigneeContactId, null);
    assert.ok(sent.includes('Fahad Rasheed'));
    assert.ok(!sent.includes('923001112223') && !sent.includes(fahad.email));
  } finally {
    fetchMock.mock.restore();
    for (const [name, value] of [['GEMINI_API_KEY', saved.key], ['AI_PROVIDER', saved.provider], ['GEMINI_API_URL', saved.url]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('intake saves one draft per task and only alerts reviewers about the ones needing review', async () => {
  let handler;
  const drafts = [];
  const alerts = [];
  const contexts = [];
  const service = createWhatsAppService({
    authInfoPath: 'backend/test-auth-boss',
    authStateFactory: async () => ({ state: { creds: {}, keys: {} }, saveCreds: async () => {} }),
    socketFactory: () => ({
      ws: { readyState: 1 }, user: { id: '923255984244:7@s.whatsapp.net' },
      ev: { on(event, fn) { if (event === 'messages.upsert') handler = fn; }, removeAllListeners() {} }, end() {}
    }),
    inboundDependencies: {
      getCheckpoint: async () => new Date('2026-10-16T03:30:00.000Z'),
      findMonitoredGroup: async () => ({ groupName: 'Team' }),
      updateGroupLastMessageAt: async () => {},
      findDraft: async () => null,
      isAllowedSender: async () => boss,
      createDraft: async (data) => { drafts.push(data); return data; },
      extractTask: async () => ({ extraction: good, additionalExtractions: [{ ...good, title: 'Update rota' }], provider: 'gemini' }),
      autoCreateTask: async (draft, context) => {
        contexts.push(context);
        if (draft.messageId.endsWith('#2')) throw new Error('database down');
        return { created: true };
      },
      broadcastDraft: async (_event, draft) => { alerts.push(draft.messageId); }
    },
    serviceLogger: quiet
  });
  await service.initialize();
  handler({ type: 'notify', messages: [{
    key: { id: 'm1', remoteJid: '1203630@g.us', participant: '447880716972@s.whatsapp.net', fromMe: false },
    messageTimestamp: Math.floor(Date.parse('2026-10-16T04:01:00.000Z') / 1000),
    message: { conversation: 'Fahad report, Fahad rota' }
  }] });
  await service.waitForInboundProcessing();
  await service.close();
  assert.deepEqual(drafts.map((draft) => draft.messageId), ['m1', 'm1#2']);
  assert.equal(contexts[0].senderPhone, '+447880716972');
  assert.deepEqual(alerts, ['m1#2'], 'a failed automatic creation must fall back to review');
});

const autoSetup = (t, { contactByNumber = boss } = {}) => {
  const calls = { created: [], updates: [], whatsapp: [], email: [] };
  const admin = { _id: id(), name: 'Admin' };
  const draft = {
    _id: id(), messageId: 'm1', groupJid: 'g@g.us', groupName: 'Team', senderName: boss.fullName,
    rawMessageText: base.messageText, aiExtraction: good, attachments: []
  };
  t.mock.method(MonitoredGroup, 'findOne', () => ({ lean: async () => ({ autoCreateTasks: true }) }));
  t.mock.method(Contact, 'findOne', async (query) => { calls.bossQuery = query; return contactByNumber; });
  t.mock.method(Contact, 'find', async () => employees);
  const none = { select: () => none, limit: () => none, lean: async () => [] };
  t.mock.method(User, 'find', () => none);
  t.mock.method(User, 'findOne', (query) => query.role ? { sort: async () => admin } : Promise.resolve(null));
  t.mock.method(Task, 'countDocuments', async () => 0);
  t.mock.method(Task, 'exists', async () => null);
  t.mock.method(Task, 'create', async (data) => { calls.created.push(data); return { ...data, _id: id() }; });
  t.mock.method(Task, 'findById', () => {
    const task = { ...calls.created.at(-1), _id: id(), toJSON() { return {}; } };
    const query = { populate: () => query, then: (resolve) => resolve(task) };
    return query;
  });
  t.mock.method(TaskDraft, 'findOneAndUpdate', async () => ({ toJSON() { return {}; } }));
  t.mock.method(TaskDraft, 'updateOne', async (_filter, update) => { calls.updates.push(update.$set.autoCreation); });
  t.mock.method(TaskEvent, 'logEvent', async () => {});
  t.mock.method(taskAssignmentNotificationService, 'enqueue', async (task, contact) => { calls.whatsapp.push([task, contact]); });
  t.mock.method(taskAssignmentEmailService, 'enqueue', async (task, contact) => { calls.email.push([task, contact]); });
  t.mock.method(notificationService, 'dispatch', async () => {});
  return { calls, draft, admin };
};
const context = { senderPhone: '+447880716972', isGroup: true, isVoice: false, provider: 'gemini' };

test('automatic creation assigns the employee and queues both WhatsApp and email', async (t) => {
  const { calls, draft, admin } = autoSetup(t);
  const outcome = await maybeAutoCreateTask(draft, context);
  assert.equal(outcome.created, true);
  assert.deepEqual(calls.bossQuery, { whatsappNumber: '+447880716972', isBoss: true, isActive: true });
  const [task] = calls.created;
  assert.equal(task.assignedContact, fahad._id);
  assert.ok(task.contactAssignmentId, 'without this id no notification is ever queued');
  assert.equal(task.creator, admin._id);
  assert.equal(task.taskKey, 'TASK-1');
  assert.equal(calls.whatsapp[0][1], fahad);
  assert.equal(calls.email[0][1], fahad);
  assert.equal(calls.updates.at(-1).created, true);
});

test('a non-boss sender leaves the draft in review and creates nothing', async (t) => {
  const { calls, draft } = autoSetup(t, { contactByNumber: null });
  const outcome = await maybeAutoCreateTask(draft, context);
  assert.equal(outcome.created, false);
  assert.equal(calls.created.length, 0);
  assert.match(calls.updates[0].reason, /not marked as a boss/);
});

test('a task key taken by a parallel task is retried with the next number', async (t) => {
  const { calls, draft } = autoSetup(t);
  let first = true;
  Task.create.mock.mockImplementation(async (data) => {
    if (first) { first = false; throw Object.assign(new Error('dup'), { code: 11000, keyPattern: { taskKey: 1 } }); }
    calls.created.push(data);
    return { ...data, _id: id() };
  });
  await maybeAutoCreateTask(draft, context);
  assert.equal(calls.created[0].taskKey, 'TASK-2');
});

const emailSetup = (sendEmail) => {
  const rows = [];
  const model = {
    async create(data) {
      if (rows.some((row) => row.assignmentId === data.assignmentId)) throw Object.assign(new Error('dup'), { code: 11000 });
      const row = { _id: id(), status: 'pending', attempts: 0, async save() {}, ...data };
      rows.push(row);
      return row;
    },
    async findOneAndUpdate(filter, update) {
      const row = rows.find((item) => item._id === filter._id && item.status === 'pending');
      if (!row) return null;
      Object.assign(row, update.$set);
      row.attempts += 1;
      return row;
    }
  };
  const task = { _id: id(), contactAssignmentId: id(), title: 'Report <b>', taskKey: 'TASK-1', description: 'Do it', priority: 'High', attachments: [] };
  const service = createTaskAssignmentEmailService({
    notificationModel: model,
    taskModel: { findById: () => ({ populate: async () => task }) },
    contactModel: { findById: async () => fahad },
    sendEmail,
    serviceLogger: quiet
  });
  return { rows, task, service };
};
const settle = () => new Promise((resolve) => setImmediate(() => setImmediate(resolve)));

test('assignment email is sent once per assignment and escapes task text', async () => {
  const sent = [];
  const { rows, task, service } = emailSetup(async (message) => { sent.push(message); return { success: true }; });
  await service.enqueue(task, fahad);
  await service.enqueue(task, fahad);
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, fahad.email);
  assert.ok(sent[0].html.includes('Report &lt;b&gt;'));
  assert.equal(rows[0].status, 'sent');
});

test('failed assignment email retries, then is reported as failed', async () => {
  const { rows, task, service } = emailSetup(async () => { throw new Error('SMTP down'); });
  await service.enqueue(task, fahad);
  await settle();
  assert.equal(rows[0].status, 'pending');
  assert.equal(rows[0].failureReason, 'SMTP down');
  for (let attempt = 2; attempt <= 5; attempt += 1) await service.deliver(rows[0]._id);
  assert.equal(rows[0].status, 'failed');
});

test('no email is queued for a contact without an address', async () => {
  const { rows, task, service } = emailSetup(async () => ({ success: true }));
  assert.equal(await service.enqueue(task, aliKhan), null);
  assert.equal(rows.length, 0);
});

test('the assignment email template keeps a multi-line title out of the subject', () => {
  const { subject } = emailService.templates.contactTaskAssigned({ contactName: 'A', taskTitle: 'One\r\nBcc: x', taskKey: 'T-1', priority: 'Low' });
  assert.ok(!/[\r\n]/.test(subject));
});

for (const [name, action, body] of [
  ['status change', 'changeStatus', { status: 'Done' }],
  ['edit', 'updateTask', { title: 'New title', status: 'Done', dueDate: '2026-12-30', assignees: [] }],
  ['archive', 'archiveTask', { isArchived: true }]
]) {
  test(`a task without a project survives ${name}`, async (t) => {
    const task = {
      _id: id(), title: 'Old', status: 'To Do', project: null, assignees: [], async save() {}, toJSON() { return { title: this.title }; }
    };
    const query = { populate: () => query, then: (resolve) => resolve(task) };
    t.mock.method(Task, 'findById', () => query);
    t.mock.method(Task, 'updateMany', async () => {});
    t.mock.method(TaskEvent, 'logEvent', async () => {});
    t.mock.method(notificationService, 'dispatch', async () => {});
    let status;
    const res = { status(code) { status = code; return this; }, json() { return this; } };
    await taskController[action](
      { params: { id: String(task._id) }, body, user: { _id: id(), role: 'Admin' } },
      res,
      (error) => { throw error; }
    );
    assert.equal(status, 200);
  });
}

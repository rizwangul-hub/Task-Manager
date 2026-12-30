import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import express from 'express';
import mongoose from 'mongoose';
import { fileController, removeUnusedFiles } from '../src/controllers/file.controller.js';
import { Comment } from '../src/models/comment.model.js';
import { Contact } from '../src/models/contact.model.js';
import { StoredFile } from '../src/models/storedFile.model.js';
import { Task } from '../src/models/task.model.js';
import { filePath, inlineType } from '../src/services/fileStore.service.js';
import multer from 'multer';

const id = () => new mongoose.Types.ObjectId();
const chain = (value) => {
  const query = {};
  for (const name of ['select', 'populate', 'lean']) query[name] = () => query;
  query.then = (resolve, reject) => Promise.resolve(value).then(resolve, reject);
  return query;
};

test('private files are stored once and open only for people who can see the task', async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'tm-files-'));
  process.env.PRIVATE_FILES_DIR = path.join(folder, 'store');
  const member = { _id: id(), role: 'Member' };
  const stranger = { _id: id(), role: 'Member' };
  let user = { _id: id(), role: 'Admin' };
  const names = { 11: 'Lease é "final".pdf', 12: 'page.html' };
  const stored = new Map();
  t.mock.method(Comment, 'findOne', (where) => chain(names[where['importFiles.id']] ? { importFiles: [{ id: where['importFiles.id'], name: names[where['importFiles.id']] }] } : null));
  t.mock.method(Comment, 'distinct', async (field) => (field === 'task' ? [id()] : [null, ...Object.keys(names)]));
  t.mock.method(StoredFile, 'distinct', async () => [...stored.keys()]);
  t.mock.method(StoredFile, 'exists', async (where) => stored.get(where.importId) || null);
  t.mock.method(StoredFile, 'findOne', (where) => chain(stored.get(where.importId) || null));
  t.mock.method(StoredFile, 'create', async (doc) => { await new StoredFile(doc).validate(); stored.set(doc.importId, doc); });
  t.mock.method(Task, 'find', () => chain([{ _id: id(), assignees: [member._id], project: { members: [] } }]));
  t.mock.method(Contact, 'find', () => chain([]));

  const app = express();
  app.use((req, res, next) => { req.user = user; next(); });
  app.get('/missing', fileController.missing);
  app.post('/add', multer({ dest: path.join(folder, 'store', 'incoming') }).single('file'), fileController.add);
  app.get('/files/:id', fileController.download);
  app.use((error, req, res, _next) => res.status(error.statusCode || 500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  t.after(async () => { server.close(); delete process.env.PRIVATE_FILES_DIR; await rm(folder, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const send = (fileId, text) => {
    const body = new FormData();
    body.append('id', fileId);
    body.append('file', new Blob([text]), '../../evil.js');
    return fetch(`${base}/add`, { method: 'POST', body });
  };

  assert.deepEqual((await (await fetch(`${base}/missing`)).json()).data, { missing: ['11', '12'], total: 2 });
  assert.equal((await send('11', 'one')).status, 201);
  assert.deepEqual((await (await send('11', 'two')).json()).data, { added: false });
  assert.equal((await send('99', 'x')).status, 404);
  assert.equal((await send('../11', 'x')).status, 400);
  assert.equal((await send('12', '<script>')).status, 201);
  assert.deepEqual(await readdir(path.join(folder, 'store', 'incoming')), []);
  assert.equal(await readFile(filePath(stored.get('monday:11')._id), 'utf8'), 'one');
  assert.deepEqual((await (await fetch(`${base}/missing`)).json()).data.missing, []);

  user = member;
  const pdf = await fetch(`${base}/files/11`);
  assert.equal(await pdf.text(), 'one');
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /^inline; filename\*=UTF-8''Lease%20%C3%A9/);
  assert.equal(pdf.headers.get('cache-control'), 'private, no-store');
  const html = await fetch(`${base}/files/12`);
  assert.equal(html.headers.get('content-type'), 'application/octet-stream');
  assert.match(html.headers.get('content-disposition'), /^attachment/);

  user = stranger;
  assert.equal((await fetch(`${base}/files/11`)).status, 404);
  assert.equal((await fetch(`${base}/files/..%2F11`)).status, 404);

  // Removing the last update that shows a file removes the file, not before
  let stillShown = true;
  t.mock.method(Comment, 'exists', async () => stillShown);
  t.mock.method(StoredFile, 'findOneAndDelete', async (where) => { const file = stored.get(where.importId); stored.delete(where.importId); return file; });
  const target = filePath(stored.get('monday:11')._id);
  await removeUnusedFiles([{ importFiles: [{ id: '11' }] }]);
  assert.equal(await readFile(target, 'utf8'), 'one');
  stillShown = false;
  await removeUnusedFiles([{ importFiles: [{ id: '11' }] }]);
  await assert.rejects(readFile(target));
});

test('only pictures and PDFs open in the browser, and file ids cannot leave the folder', () => {
  assert.deepEqual(['a.PDF', 'a.jpeg', 'a.svg', 'a.html', 'a'].map((name) => Boolean(inlineType(name))), [true, true, false, false, false]);
  for (const bad of ['../../etc/passwd', 'abcdefghijkl', '']) assert.throws(() => filePath(bad));
});

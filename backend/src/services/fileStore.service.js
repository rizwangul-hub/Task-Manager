import { mkdir, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';

/**
 * Private files on this server. The folder is outside the website and the code, so no web
 * address leads to it and a deploy does not touch it. Files are named by their database id.
 */
export const filesDir = () => path.resolve(process.env.PRIVATE_FILES_DIR || path.join(homedir(), 'task-manager-files'));
export const incomingDir = () => path.join(filesDir(), 'incoming');

export const filePath = (id) => {
  const name = String(id);
  if (!mongoose.isValidObjectId(name) || name.length !== 24) throw new Error('Invalid file id.');
  return path.join(filesDir(), name.slice(-2), name);
};

export const prepareStore = () => mkdir(incomingDir(), { recursive: true, mode: 0o700 });

export const keepFile = async (temporaryPath, id) => {
  const target = filePath(id);
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  await rename(temporaryPath, target);
};

export const dropFile = (id) => rm(filePath(id), { force: true });

const INLINE = {
  '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp'
};
/** Only these open in the browser. Everything else, such as a web page, can only be downloaded. */
export const inlineType = (name) => INLINE[path.extname(name).toLowerCase()] || null;

import apiClient from './api';
import { readZipEntry, readZipList } from '../utils/zipReader';

const AT_ONCE = 3;

/** Open a private file. The login travels with the request, so there is no link to pass on. */
export const openStoredFile = async ({ id, name }) => {
  // Opened during the click, or the browser would block it as a popup
  const canShow = /\.(pdf|jpe?g|png|gif|webp)$/i.test(name);
  const tab = canShow ? window.open('', '_blank') : null;
  try {
    const blob = await apiClient.get(`/files/${id}`, { asBlob: true });
    const url = URL.createObjectURL(blob);
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else {
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) {
    tab?.close();
    throw error;
  }
};

/** The files in the export zip that updates mention and that are not on the server yet. */
export const findMissingFiles = async (zip) => {
  const [entries, res] = await Promise.all([readZipList(zip), apiClient.get('/import/files')]);
  const wanted = new Set(res.data.missing);
  const files = entries
    .map((entry) => ({ entry, id: /^assets\/(\d+)/.exec(entry.name)?.[1] }))
    .filter(({ id }) => id && wanted.delete(id));
  return { files, here: res.data.total - res.data.missing.length, notInZip: wanted.size };
};

/** Send them a few at a time. It stops at the first problem; starting again goes on from there. */
export const sendFiles = async (zip, files, onProgress) => {
  const queue = [...files];
  let sent = 0;
  let failure = null;
  const work = async () => {
    while (queue.length && !failure) {
      const { entry, id } = queue.shift();
      try {
        const body = new FormData();
        body.append('id', id);
        body.append('file', await readZipEntry(zip, entry), id);
        await apiClient.request('/import/files', { method: 'POST', body });
        sent += 1;
        onProgress(sent, entry.bytes);
      } catch (error) {
        failure ||= error;
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  if (failure) throw failure;
};

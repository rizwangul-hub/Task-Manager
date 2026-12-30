import React, { useState } from 'react';
import { FileArchive } from 'lucide-react';
import Button from '../ui/Button';
import { findMissingFiles, sendFiles } from '../../services/fileService';
import { formatBytes } from '../../utils/date';

const files = (count) => `${count.toLocaleString()} file${count === 1 ? '' : 's'}`;

/** Second part of an import: the files that belong to the imported updates. */
export const ImportFiles = () => {
  const [zip, setZip] = useState(null);
  const [found, setFound] = useState(null);
  const [sent, setSent] = useState({ count: 0, bytes: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const look = async (file) => {
    setSent({ count: 0, bytes: 0 });
    setFound(await findMissingFiles(file));
  };

  const open = async (event) => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    setZip(file);
    setFound(null);
    setError('');
    setBusy(true);
    try {
      await look(file);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };

  const run = async () => {
    setBusy(true);
    setError('');
    let problem = '';
    try {
      await sendFiles(zip, found.files, (count, bytes) => setSent((current) => ({ count, bytes: current.bytes + bytes })));
    } catch (err) {
      problem = `${err.message || 'The transfer stopped.'} You can start again; it goes on from here.`;
    }
    try {
      await look(zip);
    } catch (err) {
      problem ||= err.message;
    }
    setError(problem);
    setBusy(false);
  };

  const total = found?.files.reduce((sum, { entry }) => sum + entry.bytes, 0) || 0;
  const isSending = busy && Boolean(found);

  return (
    <section className="import-page import-files">
      <h2>Files</h2>
      <p>Import the boards first. Then choose the export zip to bring the files of their updates. They are kept on your own server, and only people who can see the task can open them.</p>
      <label className={`btn btn-secondary btn-md ${busy ? 'is-disabled' : ''}`}>
        <FileArchive size={16} /> {zip ? 'Choose another zip' : 'Choose the export zip'}
        <input type="file" accept=".zip,application/zip" className="sr-only" disabled={busy} onChange={open} />
      </label>
      {error && <p className="form-error-banner" role="alert">{error}</p>}
      {busy && !found && <p role="status">Reading the zip…</p>}
      {found && (
        <>
          {isSending && <progress value={sent.bytes} max={total || 1} aria-label="Sending files" />}
          <div className="import-actions">
            {found.files.length > 0 && (
              <Button onClick={run} isLoading={busy} disabled={busy}>{`Bring ${files(found.files.length)}`}</Button>
            )}
            <span role="status">
              {isSending
                ? `${sent.count.toLocaleString()} of ${files(found.files.length)}, ${formatBytes(sent.bytes)} of ${formatBytes(total)}`
                : [
                  found.files.length ? formatBytes(total) : 'Nothing left to bring',
                  `${files(found.here)} already here`,
                  found.notInZip ? `${files(found.notInZip)} not in this zip` : ''
                ].filter(Boolean).join(' · ')}
            </span>
          </div>
        </>
      )}
    </section>
  );
};

export default ImportFiles;

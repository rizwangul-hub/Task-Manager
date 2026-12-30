import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Upload } from 'lucide-react';
import PageContainer from '../components/layout/PageContainer';
import Button from '../components/ui/Button';
import ImportFiles from '../components/import/ImportFiles';
import { importBoard, readImportFile } from '../services/importService';

const plural = (count, word) => `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`;

export const ImportPage = () => {
  const [content, setContent] = useState(null);
  const [chosen, setChosen] = useState(new Set());
  const [progress, setProgress] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const open = async (event) => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    setError('');
    setProgress({});
    try {
      const next = await readImportFile(file);
      setContent(next);
      setChosen(new Set(next.boards.filter((board) => board.suggested).map((board) => board.id)));
    } catch (err) {
      setContent(null);
      setError(err.message);
    }
  };

  const toggle = (id) => setChosen((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const run = async () => {
    setBusy(true);
    setError('');
    for (const board of content.boards.filter(({ id }) => chosen.has(id))) {
      const report = (value) => setProgress((current) => ({ ...current, [board.id]: value }));
      report(0);
      try {
        const added = await importBoard(board, content.people, report);
        report(added ? `${added.toLocaleString()} added` : 'Already here');
        setChosen((current) => new Set([...current].filter((id) => id !== board.id)));
      } catch (err) {
        report('Stopped');
        setError(`${board.name}: ${err.message || 'the import stopped.'} You can start again; nothing is added twice.`);
        break;
      }
    }
    setBusy(false);
  };

  const boards = content?.boards || [];
  const selected = boards.filter(({ id }) => chosen.has(id));
  const sum = (key) => selected.reduce((total, board) => total + board[key].length, 0);

  return (
    <PageContainer title="Import boards" subtitle="Bring your boards, tasks and updates here. Nobody gets an email or message about it.">
      <div className="import-page">
        <label className={`btn btn-secondary btn-md ${busy ? 'is-disabled' : ''}`}>
          <Upload size={16} /> {content ? 'Choose another file' : 'Choose the import file'}
          <input type="file" accept=".json,application/json" className="sr-only" disabled={busy} onChange={open} />
        </label>
        {error && <p className="form-error-banner" role="alert">{error}</p>}
        {content && (
          <>
            <ul className="import-boards">
              {boards.map((board) => {
                const state = progress[board.id];
                return (
                  <li key={board.id}>
                    <label>
                      <input type="checkbox" checked={chosen.has(board.id)} disabled={busy} onChange={() => toggle(board.id)} />
                      <strong>{board.name}</strong>
                    </label>
                    <span>{plural(board.items.length, 'task')}</span>
                    <span>{plural(board.updates.length, 'update')}</span>
                    <span className="import-state" aria-live="polite">
                      {typeof state === 'number' && <progress value={state} max={1} aria-label={`Importing ${board.name}`} />}
                      {typeof state === 'string' && <>{state !== 'Stopped' && <Check size={15} />} {state}</>}
                    </span>
                  </li>
                );
              })}
            </ul>
            <div className="import-actions">
              <Button onClick={run} isLoading={busy} disabled={busy || !selected.length}>
                {`Import ${plural(selected.length, 'board')}`}
              </Button>
              <span>{plural(sum('items'), 'task')}, {plural(sum('updates'), 'update')}</span>
              <Link to="/all-tasks">Open the boards</Link>
            </div>
          </>
        )}
      </div>
      <ImportFiles />
    </PageContainer>
  );
};

export default ImportPage;

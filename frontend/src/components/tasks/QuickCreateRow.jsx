import React, { useRef, useState } from 'react';

/** A new item is only a name: Enter adds it and stays ready for the next one, leaving the row adds it too. */
const QuickCreateRow = ({ columnCount, onCreate, onClose }) => {
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const input = useRef(null);
  const isCancelled = useRef(false);

  const save = async (isLeaving) => {
    const name = title.trim();
    if (saving || isCancelled.current) return;
    if (!name) {
      if (isLeaving) onClose();
      return;
    }
    setSaving(true);
    const isSaved = await onCreate(name);
    setSaving(false);
    if (!isSaved) return;
    setTitle('');
    if (isLeaving) onClose();
    else input.current?.focus();
  };

  return (
    <tr className="board-quick-create-row">
      <td />
      <td colSpan={columnCount - 1}>
        <form onSubmit={(event) => { event.preventDefault(); save(false); }}>
          <input
            ref={input}
            autoFocus
            aria-label="Name of the new item"
            placeholder="Item name"
            maxLength={200}
            value={title}
            readOnly={saving}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => save(true)}
            onKeyDown={(event) => { if (event.key === 'Escape') { isCancelled.current = true; onClose(); } }}
          />
        </form>
      </td>
    </tr>
  );
};

export default QuickCreateRow;

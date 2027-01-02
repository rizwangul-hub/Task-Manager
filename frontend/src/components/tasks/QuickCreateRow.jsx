import React, { useRef, useState } from 'react';

/**
 * A new item is only a name. Enter adds it and stays ready for the next one, leaving the row
 * adds it too. The row under a group is always there; one opened with "New item" has `onClose`.
 */
const QuickCreateRow = ({ columnCount, onCreate, onClose }) => {
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const input = useRef(null);
  const isCancelled = useRef(false);

  const save = async (isLeaving) => {
    const name = title.trim();
    if (saving) return;
    if (!name || isCancelled.current) {
      isCancelled.current = false;
      if (isLeaving) onClose?.();
      return;
    }
    setSaving(true);
    const isSaved = await onCreate(name);
    setSaving(false);
    if (!isSaved) return;
    setTitle('');
    if (isLeaving) onClose?.();
    else input.current?.focus();
  };

  return (
    <tr className={`board-quick-create-row ${onClose ? '' : 'is-fixed'}`}>
      <td className="board-check-column"><input type="checkbox" disabled aria-hidden="true" /></td>
      <td className="board-task-column">
        <form onSubmit={(event) => { event.preventDefault(); save(false); }}>
          <input
            ref={input}
            autoFocus={Boolean(onClose)}
            aria-label="Name of the new item"
            placeholder={onClose ? 'Item name' : '+ Add item'}
            maxLength={200}
            value={title}
            readOnly={saving}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => save(true)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape') return;
              isCancelled.current = true;
              setTitle('');
              event.currentTarget.blur();
            }}
          />
        </form>
      </td>
      <td colSpan={columnCount - 2} />
    </tr>
  );
};

export default QuickCreateRow;

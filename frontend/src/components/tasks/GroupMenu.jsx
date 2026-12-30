import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { LABEL_COLORS, LABEL_HEX } from '../../utils/taskOptions';

const GroupMenu = ({ title, color, isFirst, isLast, isEmpty, onRename, onColor, onMove, onRemove }) => {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!isOpen) return undefined;
    const close = (event) => { if (event.key === 'Escape' || (event.type === 'mousedown' && !ref.current?.contains(event.target))) setIsOpen(false); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [isOpen]);
  const run = (action) => () => { setIsOpen(false); action(); };

  return (
    <div className="group-menu" ref={ref}>
      <button type="button" className="group-menu-button" aria-label={`Options for group ${title}`} aria-expanded={isOpen} onClick={() => setIsOpen((open) => !open)}>
        <MoreHorizontal size={17} />
      </button>
      {isOpen && (
        <div className="group-menu-panel">
          <button type="button" onClick={run(onRename)}><Pencil size={15} /> Rename group</button>
          <div className="group-menu-colors" role="group" aria-label="Group colour">
            {LABEL_COLORS.map((option) => (
              <button type="button" key={option} aria-label={option} aria-pressed={option === color} style={{ background: LABEL_HEX[option] }} onClick={run(() => onColor(option))}>
                {option === color && <Check size={13} />}
              </button>
            ))}
          </div>
          <button type="button" disabled={isFirst} onClick={run(() => onMove(-1))}><ArrowUp size={15} /> Move up</button>
          <button type="button" disabled={isLast} onClick={run(() => onMove(1))}><ArrowDown size={15} /> Move down</button>
          <button type="button" disabled={!isEmpty} title={isEmpty ? undefined : 'Move or delete its tasks first'} onClick={run(onRemove)}><Trash2 size={15} /> Delete group</button>
        </div>
      )}
    </div>
  );
};

export default GroupMenu;

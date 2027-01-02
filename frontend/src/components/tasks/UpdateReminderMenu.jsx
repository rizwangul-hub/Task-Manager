import React, { useState } from 'react';
import { BellRing, CalendarDays, Trash2 } from 'lucide-react';
import { useDismiss } from '../../hooks/useDismiss';
import { localInput, reminderChoices, reminderText } from '../../utils/reminderTimes';

/** The bell on an update: remind only me about it, at a time I choose. */
const UpdateReminderMenu = ({ remindAt, onSet }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [custom, setCustom] = useState(null);
  const ref = useDismiss(isOpen, () => setIsOpen(false));
  const choose = (at) => { setIsOpen(false); onSet(at); };
  const label = remindAt ? `Reminder: ${reminderText(remindAt)}` : 'Remind me';

  return (
    <span className="update-menu" ref={ref}>
      <button
        type="button"
        className={`update-icon ${remindAt ? 'is-on' : ''}`}
        aria-label={label}
        title={label}
        aria-expanded={isOpen}
        onClick={() => { setCustom(null); setIsOpen(!isOpen); }}
      ><BellRing size={16} /></button>
      {isOpen && (
        <div className="update-menu-panel">
          {remindAt && <p>{label}</p>}
          {reminderChoices().map(({ name, at, when }) => (
            <button type="button" key={name} onClick={() => choose(at)}>{name} ({when})</button>
          ))}
          <hr />
          {custom === null ? (
            <button type="button" onClick={() => setCustom(localInput(new Date(Date.now() + 60 * 60000)))}><CalendarDays size={16} /> Custom time</button>
          ) : (
            <form onSubmit={(event) => { event.preventDefault(); choose(new Date(custom)); }}>
              <input type="datetime-local" autoFocus required aria-label="Date and time of the reminder" min={localInput(new Date())} value={custom} onChange={(event) => setCustom(event.target.value)} />
              <button type="submit">Set</button>
            </form>
          )}
          <button type="button" disabled={!remindAt} onClick={() => choose(null)}><Trash2 size={16} /> Cancel reminder</button>
        </div>
      )}
    </span>
  );
};

export default UpdateReminderMenu;

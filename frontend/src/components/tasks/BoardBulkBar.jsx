import React, { useState } from 'react';
import StatusOptions from '../ui/StatusOptions';
import { PRIORITY_OPTIONS, REMINDER_OPTIONS } from '../../utils/taskOptions';

const BoardBulkBar = ({ count, contacts, groupNames, onApply, onClear }) => {
  const [busy, setBusy] = useState(false);
  const apply = async (changes) => {
    setBusy(true);
    try {
      await onApply(changes);
    } finally {
      setBusy(false);
    }
  };
  const tasksText = `${count} ${count === 1 ? 'task' : 'tasks'}`;

  return (
    <div className="board-selection-bar" role="region" aria-label="Edit selected tasks">
      <strong>{busy ? 'Updating...' : `${count} selected`}</strong>
      <select aria-label="Set status" value="" disabled={busy} onChange={(event) => apply({ status: event.target.value })}>
        <option value="" disabled>Status</option>
        <StatusOptions />
      </select>
      <select aria-label="Set priority" value="" disabled={busy} onChange={(event) => apply({ priority: event.target.value })}>
        <option value="" disabled>Priority</option>
        {PRIORITY_OPTIONS.map((option) => <option key={option}>{option}</option>)}
      </select>
      <select
        aria-label="Assign contact"
        value=""
        disabled={busy}
        onChange={(event) => {
          const contact = contacts.find((item) => item._id === event.target.value);
          if (window.confirm(`Assign ${tasksText} to ${contact.fullName}? They will be notified about each one.`)) {
            void apply({ contactId: contact._id });
          }
        }}
      >
        <option value="" disabled>Assign to</option>
        {contacts.filter((contact) => contact.isActive).map((contact) => <option key={contact._id} value={contact._id}>{contact.fullName}</option>)}
      </select>
      <select
        aria-label="Move to group"
        value=""
        disabled={busy}
        onChange={(event) => {
          const name = event.target.value === '__new' ? window.prompt('Name of the new group')?.trim() : event.target.value;
          if (name) void apply({ groupTitle: name });
        }}
      >
        <option value="" disabled>Move to group</option>
        {groupNames.map((name) => <option key={name} value={name}>{name}</option>)}
        <option value="__new">+ New group</option>
      </select>
      <label>
        Due <input type="date" aria-label="Set due date" disabled={busy} onChange={(event) => { if (event.target.value.length === 10 && event.target.value > '2000') void apply({ dueDate: event.target.value }); }} />
      </label>
      <select aria-label="Set reminder" value="" disabled={busy} onChange={(event) => apply({ reminderDays: Number(event.target.value) })}>
        <option value="" disabled>Reminder</option>
        {REMINDER_OPTIONS.map(([days, name]) => <option key={days} value={days}>{name}</option>)}
      </select>
      <button type="button" disabled={busy} onClick={() => { if (window.confirm(`Delete ${tasksText}? You can bring them back from the trash.`)) void apply({ isArchived: true }); }}>Delete</button>
      <button type="button" disabled={busy} onClick={onClear}>Clear selection</button>
    </div>
  );
};

export default BoardBulkBar;

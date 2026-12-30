import React, { useEffect, useState } from 'react';
import BoardCustomCell from './BoardCustomCell';
import StatusOptions from '../ui/StatusOptions';
import { boardService } from '../../services/boardService';
import { contactService } from '../../services/contactService';
import { taskService } from '../../services/taskService';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import { arrangeColumns } from '../../utils/boardColumns';
import { PRIORITY_OPTIONS } from '../../utils/taskOptions';
import { statusOf } from '../../utils/statusStore';

const day = (value) => (value ? value.slice(0, 10) : '');

/** Every column of one task under each other, ready to change. */
const ItemColumns = ({ task, onStatusChange, onSaved }) => {
  const { canEditTask, canEditBoardTask, canManageBoard } = useAuth();
  const { toast } = useToast();
  const [columns, setColumns] = useState([]);
  const [layout, setLayout] = useState([]);
  const [contacts, setContacts] = useState([]);
  const boardId = task.project?._id || task.project || '';

  useEffect(() => {
    let isCurrent = true;
    const keep = (set) => (value) => { if (isCurrent) set(value); };
    boardService.getColumns().then((res) => res.data.columns || []).then(keep(setColumns)).catch(() => {});
    boardService.getGroups(boardId).then((res) => res.data.columns || []).then(keep(setLayout)).catch(() => {});
    contactService.getContacts({ status: 'all' }).then((res) => res.data.contacts || []).then(keep(setContacts)).catch(() => {});
    return () => { isCurrent = false; };
  }, [boardId]);

  const custom = columns.filter((column) => !column.project || column.project === boardId);
  const canEdit = canEditTask(task);
  const canEditAll = canEditBoardTask(task);

  const save = async (changes, shown = changes) => {
    try {
      await taskService.updateTask(task._id, changes);
      onSaved(shown);
    } catch (err) {
      toast.error(err.message || 'Could not save this.');
    }
  };
  const saveField = async (column, value) => {
    try {
      await boardService.setField(task._id, column.key, value);
      onSaved({
        customFields: [
          ...(task.customFields || []).filter((field) => field.key !== column.key),
          { key: column.key, label: column.label, type: column.type, value }
        ]
      });
    } catch (err) {
      toast.error(err.message || 'Could not save this.');
    }
  };

  const fields = {
    assignees: () => {
      const current = task.assignedContact;
      const logins = (task.assignees || []).map((person) => person?.name).filter(Boolean).join(', ');
      return (
        <select
          aria-label="Assigned To"
          value={current?._id || ''}
          disabled={!canManageBoard()}
          onChange={(event) => {
            const contact = contacts.find((item) => item._id === event.target.value);
            save({ contactId: contact._id }, { assignedContact: contact });
          }}
        >
          <option value="" disabled>{logins || 'Nobody yet'}</option>
          {current && !contacts.some((item) => item._id === current._id) && <option value={current._id}>{current.fullName}</option>}
          {contacts.filter((item) => item.isActive || item._id === current?._id).map((item) => <option key={item._id} value={item._id}>{item.fullName}</option>)}
        </select>
      );
    },
    status: () => (
      <select className={`is-colored status-color-${statusOf(task.status).color}`} aria-label="Status" value={task.status} disabled={!canEdit} onChange={(event) => onStatusChange(event.target.value)}>
        <StatusOptions current={task.status} />
      </select>
    ),
    priority: () => (
      <select className={`is-colored priority-${(task.priority || 'Medium').toLowerCase()}`} aria-label="Priority" value={task.priority || 'Medium'} disabled={!canEditAll} onChange={(event) => save({ priority: event.target.value })}>
        {PRIORITY_OPTIONS.map((option) => <option key={option}>{option}</option>)}
      </select>
    ),
    dueDate: () => <input type="date" aria-label="Date" value={day(task.dueDate)} disabled={!canEdit} onChange={(event) => save({ dueDate: event.target.value || null })} />
  };

  return (
    <div className="item-columns">
      {arrangeColumns(custom, layout).filter(({ key, custom: column }) => column || fields[key]).map(({ key, label, custom: column }) => (
        <div className="item-column" key={key}>
          <span>{label}</span>
          <div>
            {column
              ? <BoardCustomCell task={task} column={column} columns={custom} contacts={contacts} disabled={!canEdit} onSave={(value) => saveField(column, value)} />
              : fields[key]()}
          </div>
        </div>
      ))}
    </div>
  );
};

export default ItemColumns;

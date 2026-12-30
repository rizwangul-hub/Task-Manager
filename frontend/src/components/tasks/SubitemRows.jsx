import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { taskService } from '../../services/taskService';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import StatusOptions from '../ui/StatusOptions';
import { statusOf, useStatuses } from '../../utils/statusStore';

const SubitemRows = ({ task, contacts, onCountChange }) => {
  const { canManageBoard, canEditTask } = useAuth();
  const canManage = canManageBoard();
  useStatuses();
  const { toast } = useToast();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await taskService.getTasks({ parent: task._id, limit: 100, sortBy: 'createdAt', sortOrder: 'asc' });
      setItems(response.data.tasks || []);
      setError('');
    } catch (loadError) {
      setError(loadError.message || 'Could not load subitems.');
    }
  }, [task._id]);
  useEffect(() => { load(); }, [load]);

  const show = (next) => {
    setItems(next);
    onCountChange(task._id, { total: next.length, done: next.filter((item) => item.status === 'Done').length });
  };

  const change = async (item, changes, shown = changes) => {
    const previous = items;
    show(items.map((current) => (current._id === item._id ? { ...current, ...shown } : current)));
    try {
      if (changes.status) await taskService.changeStatus(item._id, changes.status);
      else await taskService.updateTask(item._id, changes);
    } catch (changeError) {
      show(previous);
      toast.error(changeError.message || 'Could not update the subitem.');
    }
  };

  const add = async (event) => {
    event.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    try {
      const response = await taskService.createTask({ title: title.trim(), parentTask: task._id, assignee: null });
      show([...(items || []), response.data.task]);
      setTitle('');
    } catch (addError) {
      toast.error(addError.message || 'Could not add the subitem.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async (item) => {
    if (!window.confirm(`Remove the subitem "${item.title}"?`)) return;
    try {
      await taskService.deleteTask(item._id);
      show(items.filter((current) => current._id !== item._id));
      toast.undo('Subitem moved to the trash.', async () => {
        try {
          await taskService.archiveTask(item._id, false);
          await load();
        } catch (undoError) {
          toast.error(undoError.message || 'Could not bring it back.');
        }
      });
    } catch (removeError) {
      toast.error(removeError.message || 'Could not remove the subitem.');
    }
  };

  return (
    <div className="board-subitems">
      {error && <p className="text-danger">{error} <button type="button" onClick={load}>Try again</button></p>}
      {!items && !error && <p className="text-muted">Loading subitems...</p>}
      {items?.length === 0 && !canManage && <p className="text-muted">No subitems.</p>}
      {items?.map((item) => {
        const color = statusOf(item.status).color;
        const editable = canEditTask(item);
        return (
          <div className="board-subitem" key={item._id}>
            <input
              type="checkbox"
              aria-label={`Mark ${item.title} done`}
              checked={item.status === 'Done'}
              disabled={!editable}
              onChange={(event) => change(item, { status: event.target.checked ? 'Done' : 'To Do' })}
            />
            <span className={`board-subitem-title ${item.status === 'Done' ? 'is-done' : ''}`}>{item.title}</span>
            <select
              className={`board-label-select status-color-${color}`}
              aria-label={`Status of ${item.title}`}
              value={item.status}
              disabled={!editable}
              onChange={(event) => change(item, { status: event.target.value })}
            >
              <StatusOptions current={item.status} />
            </select>
            <select
              className="board-label-select"
              aria-label={`Person for ${item.title}`}
              value={item.assignedContact?._id || ''}
              disabled={!canManage}
              onChange={(event) => change(
                item,
                { contactId: event.target.value || null },
                { assignedContact: contacts.find((contact) => contact._id === event.target.value) || null }
              )}
            >
              <option value="">Nobody</option>
              {contacts.filter((contact) => contact.isActive || contact._id === item.assignedContact?._id).map((contact) => (
                <option key={contact._id} value={contact._id}>{contact.fullName}</option>
              ))}
            </select>
            <input
              type="date"
              className="board-label-select"
              aria-label={`Due date of ${item.title}`}
              value={item.dueDate ? item.dueDate.slice(0, 10) : ''}
              disabled={!editable}
              onChange={(event) => change(item, { dueDate: event.target.value || null })}
            />
            {canManage && <button type="button" className="board-icon-button" aria-label={`Remove ${item.title}`} onClick={() => remove(item)}><Trash2 size={14} /></button>}
          </div>
        );
      })}
      {canManage && items && (
        <form className="board-subitem-add" onSubmit={add}>
          <Plus size={14} />
          <input
            placeholder="Add a subitem and press Enter"
            aria-label={`Add a subitem to ${task.title}`}
            maxLength={200}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </form>
      )}
    </div>
  );
};

export default SubitemRows;

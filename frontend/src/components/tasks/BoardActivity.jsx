import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import { boardService } from '../../services/boardService';
import { useToast } from '../../hooks/useToast';
import { formatDate, formatRelativeTime } from '../../utils/date';
import { statusOf } from '../../utils/statusStore';

const LABELS = {
  TASK_CREATED: 'Created', STATUS_CHANGED: 'Status', PRIORITY_CHANGED: 'Priority', ASSIGNMENT_CHANGED: 'Person',
  START_DATE_CHANGED: 'Start date', DUE_DATE_CHANGED: 'Due date', TASK_ARCHIVED: 'Deleted', TASK_RESTORED: 'Restored',
  COMMENT_ADDED: 'Update added', COMMENT_DELETED: 'Update deleted', ATTACHMENT_ADDED: 'File added',
  ATTACHMENT_REMOVED: 'File removed', TIME_LOGGED: 'Time logged', TIME_DELETED: 'Time deleted'
};
const labelOf = ({ action, details }) => {
  if (action !== 'TASK_UPDATED') return LABELS[action] || action;
  return details.previousGroup ? 'Moved' : 'Renamed';
};

/** The change that puts a task back, if nothing else changed that field since. */
const undoOf = ({ action, details = {}, task }) => {
  if (!task) return null;
  const day = (value) => (value ? String(value).slice(0, 10) : null);
  if (action === 'TASK_ARCHIVED') return task.isArchived ? { isArchived: false } : null;
  if (task.isArchived) return null;
  if (action === 'STATUS_CHANGED' && task.status === details.newValue) return { status: details.previousValue };
  if (action === 'PRIORITY_CHANGED' && task.priority === details.newValue) return { priority: details.previousValue };
  if (action === 'DUE_DATE_CHANGED' && day(task.dueDate) === day(details.newValue)) return { dueDate: details.previousValue || null };
  if (details.previousGroup && task.groupTitle === details.newGroup) return { groupTitle: details.previousGroup };
  return null;
};

const Change = ({ event: { action, details = {} } }) => {
  if (action === 'STATUS_CHANGED') {
    return [details.previousValue, details.newValue].map((key, index) => {
      const status = statusOf(key);
      return (
        <React.Fragment key={index}>
          {index === 1 && <ArrowRight size={13} />}
          <span className={`activity-chip status-color-${status.color}`}>{status.label}</span>
        </React.Fragment>
      );
    });
  }
  if (details.previousGroup) return <>{details.previousGroup} <ArrowRight size={13} /> {details.newGroup}</>;
  if (details.previousTitle) return <>{details.previousTitle} <ArrowRight size={13} /> {details.title}</>;
  if ('newValue' in details) {
    const show = (value) => (action.endsWith('DATE_CHANGED') && value ? formatDate(value) : value || 'None');
    return <>{show(details.previousValue)} <ArrowRight size={13} /> {show(details.newValue)}</>;
  }
  return null;
};

const BoardActivity = ({ boardId, boardName, onClose, onChanged }) => {
  const { toast } = useToast();
  const [events, setEvents] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async (before) => {
    setError('');
    try {
      const { data } = await boardService.getActivity(boardId, before);
      setEvents((current) => (before ? [...current, ...data.activity] : data.activity));
      setHasMore(data.hasMore);
    } catch (err) {
      setError(err.message || 'Could not load the activity log.');
    }
  }, [boardId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const close = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);

  const undo = async (event, changes) => {
    setBusyId(event._id);
    try {
      const { data } = await boardService.bulkUpdate([event.task._id], changes);
      if (data.failed.length) throw new Error(data.failed[0].message);
      toast.success('Change undone.');
      await Promise.all([load(), onChanged()]);
    } catch (err) {
      toast.error(err.message || 'Could not undo this change.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <aside className="board-activity" role="dialog" aria-label={`Activity log of ${boardName}`}>
      <header>
        <h2>{boardName} <span>Log</span></h2>
        <button type="button" className="modal-close-btn" aria-label="Close activity log" onClick={onClose}><X size={18} /></button>
      </header>
      <div className="board-activity-list">
        {error && <p className="form-error-banner">{error}</p>}
        {!events && !error && <p>Loading...</p>}
        {events?.length === 0 && <p>Nothing has changed on this board yet.</p>}
        {events?.map((event) => {
          const changes = undoOf(event);
          return (
            <div className="activity-row" key={event._id}>
              <time dateTime={event.createdAt} title={new Date(event.createdAt).toLocaleString()}>{formatRelativeTime(event.createdAt)}</time>
              <span className="board-avatar" title={event.user?.name || 'Someone'}>{(event.user?.name || '?').slice(0, 2).toUpperCase()}</span>
              <div>
                <strong title={event.task?.title}>{event.task?.title || event.details?.title || 'Removed task'}</strong>
                <span className="activity-change"><b>{labelOf(event)}</b> <Change event={event} /></span>
              </div>
              {changes && <button type="button" disabled={busyId === event._id} onClick={() => undo(event, changes)}>Undo</button>}
            </div>
          );
        })}
        {hasMore && <button type="button" className="board-tool-button" onClick={() => load(events.at(-1).createdAt)}>Show older</button>}
      </div>
    </aside>
  );
};

export default BoardActivity;

import React, { useEffect, useRef, useState } from 'react';
import { Eye, Link2, MoreHorizontal, Pencil, Pin, PinOff, Reply, ThumbsUp, Trash2 } from 'lucide-react';
import Button from '../ui/Button';
import { useAuth } from '../../hooks/useAuth';
import { useDismiss } from '../../hooks/useDismiss';
import { useToast } from '../../hooks/useToast';
import { taskService } from '../../services/taskService';
import { formatDateTime, formatUpdateTime } from '../../utils/date';
import { reminderText } from '../../utils/reminderTimes';
import StoredFiles from './StoredFiles';
import UpdateReminderMenu from './UpdateReminderMenu';

const initialsOf = (name = 'U') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
const names = (people) => people.map((person) => person.name).filter(Boolean).join(', ');

/** Imported updates have an empty line between every two lines, and name their files once more. */
const textOf = ({ content, importId, editedAt, importFiles = [] }) => {
  if (!importId || editedAt) return content;
  const files = new Set(importFiles.map(({ name }) => name.trim()));
  return content.replace(/^Files: .*$/, (line) => (files.size ? '' : line)).split(/\n+/).filter((line) => !files.has(line.trim())).join('\n').trim();
};

const withLinks = (text, withMentions) => text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'])/g)
  .map((part, index) => (index % 2
    ? <a key={index} href={part} target="_blank" rel="noopener noreferrer">{part}</a>
    : <React.Fragment key={index}>{withMentions(part)}</React.Fragment>));

/** One update with its replies: reminder, menu, like and reply, like in the item panel of the board. */
const UpdateCard = ({ taskId, comment, replies, canEdit, canManage, isLinked, withMentions, onChange, onDelete, onReply }) => {
  const { user, isAdmin } = useAuth();
  const { toast } = useToast();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [draft, setDraft] = useState(null); // the text while it is being edited
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const menuRef = useDismiss(isMenuOpen, () => setIsMenuOpen(false));
  const cardRef = useRef(null);
  const replyRef = useRef(null);
  useEffect(() => { if (isLinked) cardRef.current?.scrollIntoView({ block: 'center' }); }, [isLinked]);

  const isMine = comment.author?._id === user?._id;
  const likes = comment.likes || [];
  const seenBy = comment.seenBy || [];
  const isLiked = likes.some((like) => (like._id || like) === user?._id);
  const text = textOf(comment);

  /** Runs a request, then shows what the server answered. */
  const run = async (request, message) => {
    setBusy(true);
    try {
      const { data } = await request();
      onChange(comment._id, data);
      if (message) toast.success(typeof message === 'function' ? message(data) : message);
      return true;
    } catch (err) {
      toast.error(err.message || 'That did not work. Please try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const menu = (action) => () => { setIsMenuOpen(false); action(); };
  const setReminder = (at) => run(
    () => taskService.setUpdateReminder(taskId, comment._id, at),
    (data) => (data.remindAt ? `You will be reminded on ${reminderText(data.remindAt)}.` : 'Reminder cancelled.')
  );
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/all-tasks?task=${taskId}&tab=comments&update=${comment._id}`);
      toast.success('Link copied.');
    } catch {
      toast.error('The browser did not allow copying.');
    }
  };
  const saveEdit = async (event) => {
    event.preventDefault();
    if (!draft.trim()) return;
    if (draft.trim() === text || await run(() => taskService.editComment(taskId, comment._id, draft.trim()), 'Update changed.')) setDraft(null);
  };
  const sendReply = async (event) => {
    event.preventDefault();
    if (!reply.trim() || busy) return;
    setBusy(true);
    if (await onReply(comment._id, reply.trim())) setReply('');
    setBusy(false);
  };

  return (
    <div ref={cardRef} className={`comment-card item-update-card ${isLinked ? 'is-linked' : ''}`}>
      {comment.pinnedAt && <p className="update-pinned"><Pin size={13} /> Pinned to top</p>}
      <div className="comment-header">
        <div className="comment-author-info">
          <span className="item-update-avatar">{initialsOf(comment.author?.name)}</span>
          <span className="comment-author-name">{comment.author?.name || 'User'}</span>
          <span className="comment-date" title={formatDateTime(comment.createdAt)}>{formatUpdateTime(comment.createdAt)}{comment.editedAt && ' · edited'}</span>
        </div>
        <div className="update-tools">
          <UpdateReminderMenu remindAt={comment.remindAt} onSet={setReminder} />
          <span className="update-menu" ref={menuRef}>
            <button type="button" className="update-icon" aria-label="More for this update" title="More" aria-expanded={isMenuOpen} onClick={() => setIsMenuOpen(!isMenuOpen)}><MoreHorizontal size={17} /></button>
            {isMenuOpen && (
              <div className="update-menu-panel">
                {canEdit && (isMine || isAdmin) && <button type="button" onClick={menu(() => setDraft(text))}><Pencil size={16} /> Edit update</button>}
                {canEdit && <button type="button" onClick={menu(() => run(() => taskService.togglePin(taskId, comment._id)))}>{comment.pinnedAt ? <><PinOff size={16} /> Unpin</> : <><Pin size={16} /> Pin to top</>}</button>}
                <button type="button" onClick={menu(copyLink)}><Link2 size={16} /> Copy link to update</button>
                {(canManage || isMine) && <><hr /><button type="button" onClick={menu(() => { if (window.confirm('Delete this update and its replies?')) onDelete(comment._id); })}><Trash2 size={16} /> Delete update</button></>}
              </div>
            )}
          </span>
        </div>
      </div>

      {draft !== null ? (
        <form className="update-edit" onSubmit={saveEdit}>
          <textarea autoFocus aria-label="Change the update" rows={Math.min(12, Math.max(3, draft.split('\n').length + 1))} maxLength={50000} value={draft} onChange={(event) => setDraft(event.target.value)} />
          <div>
            <Button type="button" variant="secondary" size="sm" onClick={() => setDraft(null)}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" isLoading={busy} disabled={!draft.trim()}>Save</Button>
          </div>
        </form>
      ) : text && <p className="comment-body">{withLinks(text, withMentions)}</p>}
      {comment.importFiles?.length > 0 && <StoredFiles files={comment.importFiles} />}
      {seenBy.length > 0 && <p className="update-seen" title={names(seenBy) ? `Seen by ${names(seenBy)}` : undefined}><Eye size={15} /> {seenBy.length}</p>}

      <div className="item-update-actions">
        <button
          type="button"
          className={`item-update-action-btn ${isLiked ? 'is-liked' : ''}`}
          aria-pressed={isLiked}
          title={names(likes) || undefined}
          onClick={() => run(() => taskService.toggleCommentLike(taskId, comment._id))}
        >
          <ThumbsUp size={16} /> <span>{likes.length > 0 ? `Like (${likes.length})` : 'Like'}</span>
        </button>
        {canEdit && <button type="button" className="item-update-action-btn" onClick={() => replyRef.current?.focus()}><Reply size={17} /> <span>Reply{replies.length > 0 ? ` (${replies.length})` : ''}</span></button>}
      </div>

      {replies.length > 0 && (
        <div className="item-replies-list">
          {replies.map((item) => (
            <div key={item._id} className="item-reply-item">
              <span className="item-reply-avatar">{initialsOf(item.author?.name)}</span>
              <div className="item-reply-content">
                <div className="item-reply-meta">
                  <strong>{item.author?.name || 'User'}</strong>
                  <span title={formatDateTime(item.createdAt)}>{formatUpdateTime(item.createdAt)}</span>
                  {(canManage || item.author?._id === user?._id) && (
                    <button type="button" className="icon-delete-btn" title="Delete reply" aria-label="Delete reply" onClick={() => onDelete(item._id)}><Trash2 size={13} /></button>
                  )}
                </div>
                <p>{withLinks(textOf(item), withMentions)}</p>
                {item.importFiles?.length > 0 && <StoredFiles files={item.importFiles} />}
              </div>
            </div>
          ))}
        </div>
      )}

      {canEdit && (
        <form className="item-inline-reply-form" onSubmit={sendReply}>
          <span className="item-reply-avatar is-self">{initialsOf(user?.name)}</span>
          <input ref={replyRef} type="text" aria-label={`Reply to ${comment.author?.name || 'this update'}`} placeholder="Write a reply and mention others with @" value={reply} readOnly={busy} onChange={(event) => setReply(event.target.value)} />
          {reply.trim() && <Button type="submit" variant="primary" size="sm" isLoading={busy}>Reply</Button>}
        </form>
      )}
    </div>
  );
};

export default UpdateCard;

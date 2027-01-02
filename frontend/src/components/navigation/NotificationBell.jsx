import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Bell, CheckCircle2, Clock, Settings, X } from 'lucide-react';
import { useNotifications } from '../../hooks/useNotifications';
import { formatRelativeTime } from '../../utils/date';

const TABS = [['all', 'All'], ['unread', 'Unread'], ['mentions', 'Mentions']];
const EMPTY = {
  all: 'You will be told here when something changes on your tasks.',
  unread: 'You have read everything.',
  mentions: 'Nobody has mentioned you with @ yet.'
};

const Avatar = ({ alert }) => {
  if (alert.type === 'TASK_OVERDUE') return <span className="alert-avatar is-overdue"><AlertTriangle size={16} /></span>;
  if (['DEADLINE_NEAR', 'TASK_UPCOMING_DUE'].includes(alert.type)) return <span className="alert-avatar is-due"><Clock size={16} /></span>;
  const name = alert.metadata?.actorName;
  return <span className="alert-avatar">{name ? name.slice(0, 2).toUpperCase() : <Bell size={15} />}</span>;
};

const NotificationBell = ({ onOpen }) => {
  const navigate = useNavigate();
  const { unreadCount, recentNotifications, loading, fetchRecentNotifications, markAsRead, markAllAsRead, deleteNotification } = useNotifications();
  const [isOpen, setIsOpen] = useState(false);
  const [tab, setTab] = useState('all');
  const ref = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    const close = (event) => {
      if (event.key === 'Escape' || (event.type === 'mousedown' && !ref.current?.contains(event.target))) setIsOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [isOpen]);

  const choose = (next) => {
    setTab(next);
    fetchRecentNotifications(next);
  };
  const go = (path) => {
    setIsOpen(false);
    navigate(path);
  };
  const open = (alert) => {
    if (!alert.isRead) markAsRead(alert._id);
    const taskId = alert.task?._id || alert.task;
    const tabName = ['TASK_MENTION', 'TASK_COMMENT_ADDED', 'TASK_REMINDER'].includes(alert.type) ? '&tab=comments' : '';
    go(taskId ? `/all-tasks?task=${taskId}${tabName}` : '/notifications');
  };

  return (
    <div className="header-menu-container" ref={ref}>
      <button
        type="button"
        className={`header-icon-btn ${isOpen ? 'active' : ''}`}
        aria-label={`Notifications (${unreadCount} unread)`}
        aria-expanded={isOpen}
        onClick={() => {
          if (!isOpen) {
            choose('all');
            onOpen();
          }
          setIsOpen(!isOpen);
        }}
      >
        <Bell size={18} />
        {unreadCount > 0 && <span className="notification-badge-dot">{unreadCount > 99 ? '99+' : unreadCount}</span>}
      </button>

      {isOpen && (
        <div className="alert-panel" role="dialog" aria-label="Notifications">
          <header>
            <h2>Notifications</h2>
            {unreadCount > 0 && <button type="button" className="alert-link" onClick={markAllAsRead}>Mark all as read</button>}
            <button type="button" className="alert-icon" aria-label="Notification settings" title="Notification settings" onClick={() => go('/settings?tab=notifications')}><Settings size={16} /></button>
          </header>
          <div className="board-tabs" role="group" aria-label="Show notifications">
            {TABS.map(([key, label]) => (
              <button type="button" key={key} className={tab === key ? 'active' : ''} aria-pressed={tab === key} onClick={() => choose(key)}>{label}</button>
            ))}
          </div>
          <div className="alert-list">
            {recentNotifications.length === 0 && (loading ? <p className="alert-empty">Loading...</p> : (
              <div className="alert-empty"><CheckCircle2 size={30} /><p>{EMPTY[tab]}</p></div>
            ))}
            {recentNotifications.map((alert) => (
              <div className={`alert-row ${alert.isRead ? '' : 'is-unread'}`} key={alert._id}>
                <button type="button" className="alert-open" onClick={() => open(alert)}>
                  <Avatar alert={alert} />
                  <span>
                    <strong>{alert.title}</strong>
                    <span className="alert-message">{alert.message}</span>
                    <time dateTime={alert.createdAt}>{formatRelativeTime(alert.createdAt)}</time>
                  </span>
                </button>
                <button type="button" className="alert-icon" aria-label={`Remove: ${alert.title}`} title="Remove" onClick={() => deleteNotification(alert._id)}><X size={15} /></button>
              </div>
            ))}
          </div>
          <button type="button" className="alert-link alert-all" onClick={() => go('/notifications')}>See all notifications</button>
        </div>
      )}
    </div>
  );
};

export default NotificationBell;

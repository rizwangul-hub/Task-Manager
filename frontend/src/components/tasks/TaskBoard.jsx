import React, { useMemo, useRef, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  AlignLeft,
  CalendarDays,
  Check,
  ChevronUp,
  ChevronDown,
  ChevronRight,
  EyeOff,
  FolderKanban,
  GripVertical,
  Layers,
  MessageSquare,
  Palette,
  Paperclip,
  Plus,
  Search,
  ArrowUpDown,
  ContactRound,
  Maximize2,
  Trash2
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import BoardBulkBar from './BoardBulkBar';
import BoardColumnManager from './BoardColumnManager';
import BoardCustomCell from './BoardCustomCell';
import BoardGroupSummary from './BoardGroupSummary';
import FilesCell from './FilesCell';
import { useBoardDrag } from '../../hooks/useBoardDrag';
import { arrangeColumns, isColumnShown, moveBeside } from '../../utils/boardColumns';
import DateCell from './DateCell';
import QuickCreateRow from './QuickCreateRow';
import SubitemRows from './SubitemRows';
import GroupMenu from './GroupMenu';
import { TaskTimer } from '../timer/TimerControls';
import { DEFAULT_GROUP, GROUP_COLORS, LABEL_HEX, PRIORITY_OPTIONS } from '../../utils/taskOptions';
import StatusManager from './StatusManager';
import { statusOf, useStatuses } from '../../utils/statusStore';
import { formatWhatsAppNumber } from '../../utils/phone';


const SORTS = { position: 'Board order', createdAt: 'Created date', title: 'Name', status: 'Status', priority: 'Priority', dueDate: 'Date' };

const getId = (value) => (value?._id || value)?.toString();
const getInitials = (name = '') =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

const TaskBoard = ({
  tasks,
  projects,
  contacts,
  groupBy,
  visibleCols,
  onToggleColumn,
  onOpenDetails,
  onUpdateTask,
  canAdd,
  onQuickCreate,
  newItemRequest = 0,
  isOnePage = false,
  toolbarSlot,
  openTaskId,
  onDeleteTask,
  selectedProjectId,
  contactFilter,
  onFilterContact,
  sortBy,
  sortOrder,
  onChangeSort,
  columns,
  onCreateColumn,
  onSetColumnAlerts,
  onDeleteColumn,
  onSetField,
  onBulkUpdate,
  onRenameGroup,
  onSubitemCount,
  groupMeta,
  onSaveGroups,
  hideEmptyGroups,
  columnLayout,
  onSaveLayout,
  onMoveTask,
  onFileAdded
}) => {
  const { drag, begin } = useBoardDrag();
  const boardRef = useRef(null);
  const { canManageBoard, canEditTask, canEditBoardTask } = useAuth();
  const canManage = canManageBoard();
  const statuses = useStatuses();
  const [statusesOpen, setStatusesOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState({});
  const [openPopover, setOpenPopover] = useState(null);

  useEffect(() => {
    if (!openPopover) return;
    const handleClickOutside = (e) => {
      if (
        !e.target.closest('.board-status-popover') &&
        !e.target.closest('.board-assignee-popover') &&
        !e.target.closest('.board-status-pill') &&
        !e.target.closest('.board-assignee-trigger')
      ) {
        setOpenPopover(null);
      }
    };
    const handleScroll = (e) => {
      if (e.target?.closest?.('.board-status-popover') || e.target?.closest?.('.board-assignee-popover')) {
        return;
      }
      setOpenPopover(null);
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [openPopover]);
  const [contactSearch, setContactSearch] = useState('');
  const [editingTaskId, setEditingTaskId] = useState(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [newItemGroup, setNewItemGroup] = useState(null); // the group with an open "New item" row
  const [emptyCreateTitle, setEmptyCreateTitle] = useState('');
  const [selectedTaskIds, setSelectedTaskIds] = useState([]);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const columnsRef = useRef(null);
  useEffect(() => {
    if (!columnsOpen) return undefined;
    const close = (event) => { if (!columnsRef.current?.contains(event.target) && !event.target.closest('.board-column-adder')) setColumnsOpen(false); };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [columnsOpen]);
  const [expandedTaskIds, setExpandedTaskIds] = useState([]);
  const customColumns = columns;

  const groups = useMemo(() => {
    const result = new Map();
    tasks.forEach((task) => {
      let title = 'Tasks';
      if (groupBy === 'status') title = task.status || 'Unspecified';
      if (groupBy === 'priority') title = task.priority || 'Unspecified';
      if (groupBy === 'groupTitle') title = task.groupTitle || 'General Tasks';
      if (!result.has(title)) result.set(title, []);
      result.get(title).push(task);
    });
    if (groupBy !== 'groupTitle') return [...result.entries()];
    // Saved groups come first in their saved order, then any group only the tasks know
    const saved = groupMeta.map(({ title }) => title);
    return [...new Set([...saved, ...result.keys()])]
      .map((title) => [title, result.get(title) || []])
      .filter(([, items]) => items.length || !hideEmptyGroups);
  }, [tasks, groupBy, groupMeta, hideEmptyGroups]);
  const colorOf = (title, index) => {
    if (groupBy === 'status') return statusOf(title).color;
    return groupMeta.find((group) => group.title === title)?.color || GROUP_COLORS[index % GROUP_COLORS.length];
  };
  const groupNames = [...new Set([DEFAULT_GROUP, ...groupMeta.map(({ title }) => title), ...tasks.map((task) => task.groupTitle || DEFAULT_GROUP)])];
  // Groups hidden by a filter must stay in the saved list
  const allGroups = () => {
    const known = groupMeta.map(({ title, color }) => ({ title, color }));
    groups.forEach(([title], index) => { if (!known.some((group) => group.title === title)) known.push({ title, color: colorOf(title, index) }); });
    return known;
  };
  // A task that left the page through a filter must not be edited by mistake.
  const selectedIds = selectedTaskIds.filter((id) => tasks.some((task) => task._id === id));

  const toggleSelected = (taskId) => {
    setSelectedTaskIds((selected) =>
      selected.includes(taskId)
        ? selected.filter((id) => id !== taskId)
        : [...selected, taskId]
    );
  };

  const saveTitle = async (task) => {
    const title = editingTitle.trim();
    setEditingTaskId(null);
    if (!title || title === task.title) return;
    await onUpdateTask(task, { title });
  };

  const createIn = (title, group, groupTasks, isLast) => {
    const field = { status: 'status', priority: 'priority', groupTitle: 'groupTitle' }[groupBy];
    // New items start at the top of the board; "Add item" under a group means the end of that group
    return onQuickCreate(title, field ? { [field]: group } : {}, isLast ? groupTasks.at(-1)?._id : null);
  };

  // The "New item" button adds to the first group, like the row under each group does
  const handledRequest = useRef(newItemRequest);
  useEffect(() => {
    if (handledRequest.current === newItemRequest) return;
    handledRequest.current = newItemRequest;
    if (groups.length) {
      setCollapsedGroups((state) => ({ ...state, [groups[0][0]]: false }));
      setNewItemGroup(groups[0][0]);
      boardRef.current?.querySelector('.board-groups')?.scrollTo({ top: 0, left: 0 });
    } else boardRef.current?.querySelector('.board-empty-create input')?.focus();
  }, [newItemRequest, groups]);

  const addGroup = async () => {
    const name = window.prompt('Name of the new group')?.trim().slice(0, 80);
    if (!name) return;
    const known = allGroups();
    if (known.some((group) => group.title === name) ||
      await onSaveGroups([...known, { title: name, color: GROUP_COLORS[known.length % GROUP_COLORS.length] }])) {
      // Ready for its first item, once the new group is on the page
      setTimeout(() => boardRef.current?.querySelector(`[data-group="${CSS.escape(name)}"] .is-fixed form input`)?.focus(), 60);
    }
  };

  const moveGroup = (title, step) => {
    const list = allGroups();
    // Swap with the neighbour on screen; a filter may hide groups in between
    const shown = groups.map(([name]) => name);
    const neighbour = shown[shown.indexOf(title) + step];
    const from = list.findIndex((group) => group.title === title);
    const to = list.findIndex((group) => group.title === neighbour);
    if (to < 0) return;
    [list[from], list[to]] = [list[to], list[from]];
    void onSaveGroups(list);
  };

  const renameGroup = async (title) => {
    const name = window.prompt('New name for this group', title)?.trim().slice(0, 80);
    if (!name || name === title) return;
    await onRenameGroup(title, name);
  };

  const addableColumns = [
    ['files', 'Files', Paperclip],
    ['assignees', 'Person', ContactRound],
    ['status', 'Status', Check],
    ['dueDate', 'Date', CalendarDays],
    ['priority', 'Priority', Layers],
    ['timeSpent', 'Time tracked', AlignLeft],
    ['key', 'Task ID', AlignLeft]
  ];

  const allColumns = arrangeColumns(customColumns, columnLayout);
  const shownColumns = allColumns.filter(({ key }) => isColumnShown(key, visibleCols));
  const titleWidth = columnLayout.find(({ key }) => key === 'title')?.width || (window.innerWidth <= 768 ? 210 : Math.round(Math.min(520, Math.max(290, window.innerWidth * 0.34))));
  const widths = { title: titleWidth, ...Object.fromEntries(allColumns.map(({ key, width }) => [key, width])) };
  const saveColumns = (columns, changed = {}) => onSaveLayout([
    { key: 'title', width: changed.title || columnLayout.find(({ key }) => key === 'title')?.width || null },
    ...columns.map(({ key }) => ({ key, width: changed[key] || columnLayout.find((column) => column.key === key)?.width || null }))
  ]);

  const beginResize = (event, key) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const handle = event.currentTarget;
    const startX = event.clientX;
    let width = widths[key];
    const show = (value) => boardRef.current?.style.setProperty(`--w-${key}`, `${value}px`);
    const move = (moveEvent) => {
      width = Math.round(Math.min(600, Math.max(60, widths[key] + moveEvent.clientX - startX)));
      show(width);
    };
    const end = async () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('lostpointercapture', end);
      if (width !== widths[key] && !await saveColumns(allColumns, { [key]: width })) show(widths[key]);
    };
    handle.setPointerCapture(event.pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', end);
  };

  const findColumn = (x, y) => {
    const cell = document.elementFromPoint(x, y)?.closest('th[data-column]');
    if (!cell) return null;
    const box = cell.getBoundingClientRect();
    return { anchorId: cell.dataset.column, side: x < box.left + box.width / 2 ? 'before' : 'after' };
  };
  const moveColumn = (key, { anchorId, side }) => {
    if (key !== anchorId) void saveColumns(moveBeside(allColumns, (column) => column.key === key, (column) => column.key === anchorId, side));
  };
  const columnKeys = (event, key) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    if (event.shiftKey) {
      void saveColumns(allColumns, { [key]: Math.min(600, Math.max(60, widths[key] + step * 20)) });
      return;
    }
    const neighbour = shownColumns[shownColumns.findIndex((column) => column.key === key) + step];
    if (neighbour) moveColumn(key, { anchorId: neighbour.key, side: step < 0 ? 'before' : 'after' });
  };

  const findTaskPlace = (x, y) => {
    const element = document.elementFromPoint(x, y);
    const group = element?.closest('[data-group]');
    if (!group) return null;
    const title = group.dataset.group;
    const row = element.closest('tr[data-task]');
    if (row) {
      const box = row.getBoundingClientRect();
      return { group: title, anchorId: row.dataset.task, side: y < box.top + box.height / 2 ? 'before' : 'after' };
    }
    const subitems = element.closest('tr[data-parent]');
    if (subitems) return { group: title, anchorId: subitems.dataset.parent, side: 'after' };
    const items = groups.find(([name]) => name === title)?.[1] || [];
    if (!items.length) return { group: title, anchorId: null, side: null };
    const isTop = Boolean(element.closest('.board-group-header, thead'));
    return { group: title, anchorId: items[isTop ? 0 : items.length - 1]._id, side: isTop ? 'before' : 'after' };
  };
  const dropTask = (task, fromGroup, { group, anchorId, side }) => {
    if (anchorId === task._id && group === fromGroup) return;
    const field = { status: 'status', priority: 'priority', groupTitle: 'groupTitle' }[groupBy];
    onMoveTask(task, field && group !== fromGroup ? { [field]: group } : null, anchorId && anchorId !== task._id ? { anchorId, side } : null);
  };
  const taskKeys = (event, task, items, title) => {
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const neighbour = items[items.indexOf(task) + step];
    if (neighbour) dropTask(task, title, { group: title, anchorId: neighbour._id, side: step < 0 ? 'before' : 'after' });
    // The row moved on the page; keep the keyboard on its handle
    const grip = event.currentTarget;
    requestAnimationFrame(() => grip.focus());
  };

  const findGroup = (x, y) => {
    const group = document.elementFromPoint(x, y)?.closest('[data-group]');
    if (!group) return null;
    const box = group.getBoundingClientRect();
    return { anchorId: group.dataset.group, side: y < box.top + box.height / 2 ? 'before' : 'after' };
  };
  const dropGroup = (title, { anchorId, side }) => {
    if (title !== anchorId) void onSaveGroups(moveBeside(allGroups(), (group) => group.title === title, (group) => group.title === anchorId, side));
  };

  const popoverOf = (task) => (openPopover?.taskId === task._id ? openPopover.type : null);

  const renderAssignee = (task) => {
    const { assignedContact } = task;
    // Imported tasks can belong to people who are not a contact yet
    const logins = (assignedContact ? [] : task.assignees || []).filter((person) => person?.name);
    const popoverId = popoverOf(task);
    return (
      <td className="board-cell-popover">
        <button
          type="button"
          className="board-assignee-trigger"
          aria-label={`Assign contact to ${task.title}`}
          disabled={!canManage}
          onClick={(e) => {
            if (popoverId === 'assignees') {
              setOpenPopover(null);
            } else {
              const rect = e.currentTarget.getBoundingClientRect();
              setOpenPopover({
                taskId: task._id,
                type: 'assignees',
                rect: { top: rect.top, bottom: rect.bottom, left: rect.left, width: rect.width, height: rect.height }
              });
              setContactSearch('');
            }
          }}
        >
          {assignedContact
            ? <span className="board-avatar" title={assignedContact.fullName}>{getInitials(assignedContact.fullName)}</span>
            : logins.length
              ? <span className="board-people">{logins.slice(0, 3).map((person) => <span className="board-avatar" key={person._id} title={person.name}>{getInitials(person.name)}</span>)}</span>
              : <span className="board-avatar board-avatar-empty"><Plus size={14} /></span>}
        </button>
        {popoverId === 'assignees' && openPopover?.rect && createPortal(
          <div
            className="board-popover board-assignee-popover board-assignee-popover-portal"
            style={{
              position: 'fixed',
              zIndex: 99999,
              width: '260px',
              left: `${Math.max(12, Math.min(window.innerWidth - 272, openPopover.rect.left + (openPopover.rect.width / 2) - 130))}px`,
              ...(openPopover.rect.top > 250
                ? { bottom: `${window.innerHeight - openPopover.rect.top + 6}px`, top: 'auto' }
                : { top: `${openPopover.rect.bottom + 6}px`, bottom: 'auto' }),
              maxHeight: '320px',
              overflowY: 'auto'
            }}
          >
            <div className="board-popover-title">Assign contact</div>
            <div className="board-assignee-search"><Search size={14} /><input autoFocus placeholder="Search contacts" value={contactSearch} onChange={(event) => setContactSearch(event.target.value)} /></div>
            <p>The contact will be told by WhatsApp, and by email if they have an address.</p>
            <div className="board-assignee-list">
              {contacts.filter((contact) => contact.isActive &&
                `${contact.fullName} ${contact.whatsappNumber}`.toLowerCase().includes(contactSearch.toLowerCase())
              ).map((contact) => {
                const selected = getId(assignedContact) === getId(contact);
                return <button type="button" key={contact._id} onClick={() => {
                  setOpenPopover(null);
                  if (!selected) void onUpdateTask(task, { contactId: contact._id });
                }}><span className="board-avatar">{getInitials(contact.fullName)}</span><span>{contact.fullName} · {formatWhatsAppNumber(contact.whatsappNumber)}</span>{selected && <Check size={15} />}</button>;
              })}
              {contacts.every((contact) => !contact.isActive) && <p>No active contacts. Add one from Contacts.</p>}
            </div>
          </div>,
          document.body
        )}
      </td>
    );
  };

  const renderStatus = (task) => {
    const status = statusOf(task.status);
    const popoverId = popoverOf(task);
    return (
      <td className="board-cell-popover">
        <button
          type="button"
          className={`board-status-pill status-color-${status.color}`}
          disabled={!canEditTask(task)}
          onClick={(e) => {
            if (popoverId === 'status') {
              setOpenPopover(null);
            } else {
              const rect = e.currentTarget.getBoundingClientRect();
              setOpenPopover({
                taskId: task._id,
                type: 'status',
                rect: { top: rect.top, bottom: rect.bottom, left: rect.left, width: rect.width, height: rect.height }
              });
            }
          }}
        >
          {status.label}
        </button>
        {popoverId === 'status' && canEditTask(task) && openPopover?.rect && createPortal(
          <div
            className="board-popover board-status-popover board-status-popover-portal"
            style={{
              position: 'fixed',
              zIndex: 99999,
              width: '160px',
              left: `${Math.max(12, Math.min(window.innerWidth - 172, openPopover.rect.left + (openPopover.rect.width / 2) - 80))}px`,
              ...(openPopover.rect.top > 200
                ? { bottom: `${window.innerHeight - openPopover.rect.top + 6}px`, top: 'auto' }
                : { top: `${openPopover.rect.bottom + 6}px`, bottom: 'auto' }),
              maxHeight: '270px',
              overflowY: 'auto'
            }}
          >
            {statuses.filter((option) => !option.isHidden || option.key === task.status).map((option) => (
              <button
                type="button"
                key={option.key}
                onClick={() => {
                  setOpenPopover(null);
                  void onUpdateTask(task, { status: option.key });
                }}
              >
                <span className={`status-swatch status-color-${option.color}`} />
                {option.label}
                {task.status === option.key && <Check size={14} />}
              </button>
            ))}
            {canManage && <button type="button" className="board-edit-statuses" onClick={() => { setOpenPopover(null); setStatusesOpen(true); }}>Edit statuses</button>}
          </div>,
          document.body
        )}
      </td>
    );
  };

  const renderCell = ({ key, custom }, task) => {
    if (custom) {
      return (
        <td className={custom.type === 'Date' ? 'has-date' : undefined}>
          <BoardCustomCell task={task} column={custom} columns={customColumns} contacts={contacts} disabled={!canEditTask(task)} onSave={(value) => onSetField(task, custom, value)} />
        </td>
      );
    }
    switch (key) {
      case 'assignees': return renderAssignee(task);
      case 'status': return renderStatus(task);
      case 'priority': return <td className="board-priority-cell"><select className={`board-priority priority-${(task.priority || 'Medium').toLowerCase()}`} aria-label={`Priority of ${task.title}`} value={task.priority || 'Medium'} disabled={!canEditBoardTask(task)} onChange={(event) => void onUpdateTask(task, { priority: event.target.value })}>{PRIORITY_OPTIONS.map((option) => <option key={option}>{option}</option>)}</select></td>;
      case 'dueDate': return <td className="has-date"><DateCell label={`Due date for ${task.title}`} value={task.dueDate} disabled={!canEditTask(task)} onSave={(dueDate) => void onUpdateTask(task, { dueDate })} /></td>;
      case 'timeSpent': return <td><TaskTimer task={task} disabled={!canEditTask(task)} /></td>;
      case 'files': return <td><FilesCell task={task} disabled={!canEditTask(task)} onOpen={() => onOpenDetails(task, 'attachments')} onAdded={onFileAdded} /></td>;
      default: return <td className="board-task-key">{task.taskKey}</td>;
    }
  };

  return (
    <div className="monday-board-layout" ref={boardRef} style={{
      ...Object.fromEntries(Object.entries(widths).map(([key, width]) => [`--w-${key}`, `${width}px`])),
      '--board-width': `calc(92px + ${['title', ...shownColumns.map(({ key }) => key)].map((key) => `var(--w-${key})`).join(' + ')})`
    }}>
      <section className="monday-board" aria-label="Task board">
        {toolbarSlot && createPortal(
          <div className="board-toolbar">
            <div className="board-toolbar-actions">
              <label className={`board-tool tool-person ${contactFilter ? 'is-on' : ''}`}>
                <ContactRound size={16} /> <span>{contacts.find((contact) => contact._id === contactFilter)?.fullName || 'Person'}</span>
                <select aria-label="Show the items of one person" value={contactFilter} onChange={(event) => onFilterContact(event.target.value)}>
                  <option value="">Everyone</option>
                  {contacts.filter((contact) => contact.isActive).map((contact) => (
                    <option value={contact._id} key={contact._id}>{contact.fullName}</option>
                  ))}
                </select>
              </label>
              <span className="tool-sort">
                <label className={`board-tool ${sortBy !== 'position' ? 'is-on' : ''}`}>
                  <ArrowUpDown size={16} /> <span>{sortBy === 'position' ? 'Sort' : `Sort: ${SORTS[sortBy]}`}</span>
                  <select value={sortBy} aria-label="Sort items" onChange={(event) => onChangeSort(event.target.value, event.target.value === 'createdAt' ? 'desc' : 'asc')}>
                    {Object.entries(SORTS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                  </select>
                </label>
                {sortBy !== 'position' && <button type="button" className="board-tool" aria-label="Turn the order around" onClick={() => onChangeSort(sortBy, sortOrder === 'asc' ? 'desc' : 'asc')}>
                  {sortOrder === 'asc' ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>}
              </span>
              <span className="tool-columns" ref={columnsRef}>
                <button type="button" className="board-tool" aria-expanded={columnsOpen} onClick={() => setColumnsOpen((open) => !open)}>
                  <EyeOff size={16} /> Hide
                </button>
                {columnsOpen && (
                  <div className="board-columns-popover">
                    <strong>Show, hide or add columns</strong>
                    <button type="button" className="sheet-done mobile-only" onClick={() => setColumnsOpen(false)}>Done</button>
                    {addableColumns.map(([key, label, Icon]) => (
                      <label key={key}>
                        <input type="checkbox" checked={Boolean(visibleCols[key])} onChange={() => onToggleColumn(key)} />
                        <Icon size={14} /> {label}
                      </label>
                    ))}
                    {canManage && (
                      <BoardColumnManager
                        columns={customColumns}
                        visibleCols={visibleCols}
                        onToggle={onToggleColumn}
                        selectedProject={projects.find((project) => project._id === selectedProjectId)}
                        onCreate={onCreateColumn}
                        onSetAlerts={onSetColumnAlerts}
                        onDelete={onDeleteColumn}
                      />
                    )}
                  </div>
                )}
              </span>
              {canManage && <button type="button" className="board-tool tool-statuses" onClick={() => setStatusesOpen(true)}><Palette size={16} /> Statuses</button>}
            </div>
          </div>,
          toolbarSlot
        )}

        {selectedIds.length > 0 && canManage && (
          <BoardBulkBar
            count={selectedIds.length}
            contacts={contacts}
            groupNames={groupNames}
            onApply={async (changes) => {
              if (await onBulkUpdate(selectedIds, changes)) setSelectedTaskIds([]);
            }}
            onClear={() => setSelectedTaskIds([])}
          />
        )}

        {statusesOpen && <StatusManager onClose={() => setStatusesOpen(false)} />}

        <div className="board-groups">
          {groups.map(([groupTitle, groupTasks], groupIndex) => {
            const isCollapsed = Boolean(collapsedGroups[groupTitle]);
            const color = colorOf(groupTitle, groupIndex);
            const columnCount = 3 + shownColumns.length;
            const isTaskTarget = drag?.kind === 'task' && drag.target?.group === groupTitle;
            const groupDrop = drag?.kind === 'group' && drag.id !== groupTitle && drag.target?.anchorId === groupTitle ? `is-drop-${drag.target.side}` : '';
            return (
              <section className={`board-group ${isTaskTarget ? 'is-task-target' : ''} ${groupDrop}`} data-group={groupTitle} style={{ '--group-color': LABEL_HEX[color] }} key={groupTitle}>
                <header className="board-group-header">
                  {canManage && groupBy === 'groupTitle' && (
                    <span className="board-grip" title="Drag to move this group" onPointerDown={(event) => begin(event, { kind: 'group', id: groupTitle, label: groupTitle, find: findGroup, drop: (target) => dropGroup(groupTitle, target) })}><GripVertical size={15} /></span>
                  )}
                  <button
                    type="button"
                    className="group-collapse-button"
                    aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${groupTitle}`}
                    onClick={() => setCollapsedGroups((state) => ({ ...state, [groupTitle]: !state[groupTitle] }))}
                  >
                    {isCollapsed ? <ChevronRight size={17} /> : <ChevronDown size={17} />}
                  </button>
                  <h3>
                    {canManage && groupBy === 'groupTitle'
                      ? <button type="button" className="board-group-name" title="Rename group" onClick={() => renameGroup(groupTitle)}>{groupTitle}</button>
                      : groupBy === 'status' ? statusOf(groupTitle).label : groupTitle}
                  </h3>
                  <span className="board-group-count">{groupTasks.length || 'No'} {groupTasks.length === 1 ? 'Item' : 'Items'}{isOnePage && ' on this page'}</span>
                  {canManage && groupBy === 'groupTitle' && (
                    <GroupMenu
                      title={groupTitle}
                      color={color}
                      isFirst={groupIndex === 0}
                      isLast={groupIndex === groups.length - 1}
                      isEmpty={groupTasks.length === 0}
                      onRename={() => renameGroup(groupTitle)}
                      onColor={(next) => void onSaveGroups(allGroups().map((group) => (group.title === groupTitle ? { ...group, color: next } : group)))}
                      onMove={(step) => moveGroup(groupTitle, step)}
                      onRemove={() => void onSaveGroups(allGroups().filter((group) => group.title !== groupTitle))}
                    />
                  )}
                </header>

                {!isCollapsed && (
                  <div className="board-table-scroll">
                    <table className="monday-data-table" style={{ minWidth: 'var(--board-width)' }}>
                      <colgroup>
                        <col style={{ width: 52 }} />
                        <col style={{ width: 'var(--w-title)' }} />
                        {shownColumns.map(({ key }) => <col key={key} style={{ width: `var(--w-${key})` }} />)}
                        <col />
                      </colgroup>
                      <thead>
                        <tr>
                          <th className="board-check-column"><input type="checkbox" aria-label={`Select all ${groupTitle} tasks`} checked={groupTasks.length > 0 && groupTasks.every((task) => selectedTaskIds.includes(task._id))} onChange={() => {
                            const ids = groupTasks.map((task) => task._id);
                            const allSelected = ids.every((id) => selectedTaskIds.includes(id));
                            setSelectedTaskIds((selected) => allSelected ? selected.filter((id) => !ids.includes(id)) : [...new Set([...selected, ...ids])]);
                          }} /></th>
                          <th className="board-task-column">Item{canManage && <span className="board-column-resizer" title="Drag to change the width" onPointerDown={(event) => beginResize(event, 'title')} />}</th>
                          {shownColumns.map(({ key, label }) => (
                            <th
                              key={key}
                              data-column={key}
                              className={drag?.kind === 'column' && drag.id !== key && drag.target?.anchorId === key ? `is-drop-${drag.target.side}` : ''}
                            >
                              {canManage ? (
                                <span
                                  className="board-column-name"
                                  role="button"
                                  tabIndex={0}
                                  aria-label={`${label} column. Left and right arrow move it, with Shift they change its width`}
                                  title="Drag to move this column"
                                  onPointerDown={(event) => begin(event, { kind: 'column', id: key, label, find: findColumn, drop: (target) => moveColumn(key, target) })}
                                  onKeyDown={(event) => columnKeys(event, key)}
                                >{label}</span>
                              ) : label}
                              {canManage && <span className="board-column-resizer" title="Drag to change the width" onPointerDown={(event) => beginResize(event, key)} />}
                            </th>
                          ))}
                          <th className="board-column-adder">
                            {canManage && <button type="button" aria-label="Add board column" onClick={() => setColumnsOpen((open) => !open)}><Plus size={16} /></button>}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {newItemGroup === groupTitle && canAdd && (
                          <QuickCreateRow columnCount={columnCount} onCreate={(title) => createIn(title, groupTitle, groupTasks, false)} onClose={() => setNewItemGroup(null)} />
                        )}
                        {groupTasks.map((task) => {
                          const dropSide = drag?.kind === 'task' && drag.target?.anchorId === task._id && drag.id !== task._id ? drag.target.side : null;
                          return (
                            <React.Fragment key={task._id}>
                            <tr data-task={task._id} className={`${selectedTaskIds.includes(task._id) || openTaskId === task._id ? 'is-selected' : ''} ${dropSide ? `is-drop-${dropSide}` : ''} ${drag?.id === task._id ? 'is-dragged' : ''}`}>
                              <td className="board-check-column">
                                {canManage && (
                                  <button
                                    type="button"
                                    className="board-grip"
                                    aria-label={`Move ${task.title}. Use the up and down arrows`}
                                    title="Drag to move this task"
                                    onPointerDown={(event) => begin(event, { kind: 'task', id: task._id, label: task.title, find: findTaskPlace, drop: (target) => dropTask(task, groupTitle, target) })}
                                    onKeyDown={(event) => taskKeys(event, task, groupTasks, groupTitle)}
                                  ><GripVertical size={15} /></button>
                                )}
                                <input type="checkbox" checked={selectedTaskIds.includes(task._id)} aria-label={`Select ${task.title}`} onChange={() => toggleSelected(task._id)} />
                              </td>
                              <td className="board-task-column">
                                <div className="board-task-cell" onClick={(event) => { if (event.target === event.currentTarget) onOpenDetails(task); }}>
                                  {!task.parentTask && (
                                    <button
                                      type="button"
                                      className={`board-subitem-toggle ${task.subitems?.total > 0 ? 'has-subitems' : ''}`}
                                      aria-expanded={expandedTaskIds.includes(task._id)}
                                      aria-label={`Subitems of ${task.title}`}
                                      title="Subitems"
                                      onClick={() => setExpandedTaskIds((current) => current.includes(task._id)
                                        ? current.filter((id) => id !== task._id)
                                        : [...current, task._id])}
                                    >
                                      {expandedTaskIds.includes(task._id) ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                      {task.subitems?.total > 0 && `${task.subitems.done}/${task.subitems.total}`}
                                    </button>
                                  )}
                                  {editingTaskId === task._id && canEditBoardTask(task) ? (
                                    <input
                                      autoFocus
                                      className="board-inline-title"
                                      value={editingTitle}
                                      onChange={(event) => setEditingTitle(event.target.value)}
                                      onBlur={() => saveTitle(task)}
                                      onKeyDown={(event) => {
                                        if (event.key === 'Enter') event.currentTarget.blur();
                                        if (event.key === 'Escape') setEditingTaskId(null);
                                      }}
                                      aria-label="Edit task title"
                                    />
                                  ) : (
                                    <button
                                      type="button"
                                      className="board-task-title"
                                      onClick={() => {
                                        // On a phone a tap opens the task, like the rest of the row's buttons
                                        if (canEditBoardTask(task) && !window.matchMedia('(max-width: 768px)').matches) {
                                          setEditingTaskId(task._id);
                                          setEditingTitle(task.title);
                                        } else {
                                          onOpenDetails(task, 'overview');
                                        }
                                      }}
                                      title={task.title}
                                    >{task.title}</button>
                                  )}
                                  <button type="button" className="board-row-tool" aria-label={`Open ${task.title} details`} title="Open" onClick={() => onOpenDetails(task)}><Maximize2 size={14} /></button>
                                  {canManage && onDeleteTask && (
                                    <button type="button" className="board-row-tool is-delete" aria-label={`Delete ${task.title}`} title="Delete" onClick={() => onDeleteTask(task._id, task.title)}><Trash2 size={14} /></button>
                                  )}
                                  <button
                                    type="button"
                                    className={`board-updates-button ${task.commentCount > 0 ? 'has-updates' : ''}`}
                                    title={task.commentCount > 0 ? `${task.commentCount} updates` : 'Start conversation'}
                                    onClick={() => onOpenDetails(task, 'comments')}
                                  >
                                    <MessageSquare size={16} />
                                    {task.commentCount > 0 && <span className="board-updates-count">{task.commentCount}</span>}
                                  </button>
                                </div>
                              </td>
                              {shownColumns.map((column) => <React.Fragment key={column.key}>{renderCell(column, task)}</React.Fragment>)}
                              <td />
                            </tr>
                            {expandedTaskIds.includes(task._id) && (
                              <tr data-parent={task._id}>
                                <td className="board-subitems-cell" colSpan={columnCount}>
                                  <SubitemRows task={task} contacts={contacts} onCountChange={onSubitemCount} />
                                </td>
                              </tr>
                            )}
                            </React.Fragment>
                          );
                        })}
                        {canAdd && <QuickCreateRow columnCount={columnCount} onCreate={(title) => createIn(title, groupTitle, groupTasks, true)} />}
                        <BoardGroupSummary tasks={groupTasks} columns={shownColumns} allColumns={customColumns} />
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
          {canAdd && groups.length === 0 && (
            <form
              className="board-empty-create"
              onSubmit={async (event) => {
                event.preventDefault();
                if (!emptyCreateTitle.trim()) return;
                if (await onQuickCreate(emptyCreateTitle.trim(), {})) setEmptyCreateTitle('');
              }}
            >
              <FolderKanban size={24} />
              <strong>No items on this board yet</strong>
              <span>Type a name to add the first one. People and dates are set on the board.</span>
              <div>
                <input
                  aria-label="Name of the new item"
                  placeholder="Item name"
                  value={emptyCreateTitle}
                  onChange={(event) => setEmptyCreateTitle(event.target.value)}
                />
                <button type="submit" disabled={!emptyCreateTitle.trim()}><Plus size={15} /> Add item</button>
              </div>
            </form>
          )}
          {canManage && groupBy === 'groupTitle' && groups.length > 0 && (
            <button type="button" className="board-add-group-button" onClick={addGroup}>
              <Plus size={16} /> Add new group
            </button>
          )}
        </div>
      </section>
    </div>
  );
};

export default TaskBoard;

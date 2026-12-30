import React, { useMemo, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  AlignLeft,
  CalendarDays,
  Check,
  ChevronUp,
  ChevronDown,
  ChevronRight,
  Columns3,
  FolderKanban,
  Layers,
  MessageSquare,
  Palette,
  Plus,
  Search,
  ContactRound,
  Trash2,
  X
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import BoardBulkBar from './BoardBulkBar';
import BoardColumnManager from './BoardColumnManager';
import BoardCustomCell from './BoardCustomCell';
import BoardGroupSummary from './BoardGroupSummary';
import SubitemRows from './SubitemRows';
import GroupMenu from './GroupMenu';
import { DEFAULT_GROUP, LABEL_HEX, PRIORITY_OPTIONS } from '../../utils/taskOptions';
import StatusManager from './StatusManager';
import { statusOf, useStatuses } from '../../utils/statusStore';
import { formatWhatsAppNumber } from '../../utils/phone';

const GROUP_COLORS = ['blue', 'green', 'purple', 'orange', 'red', 'sky'];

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
  onQuickCreate,
  onDeleteTask,
  selectedProjectId,
  contactFilter,
  onFilterContact,
  sortBy,
  sortOrder,
  onChangeSort,
  columns,
  onCreateColumn,
  onDeleteColumn,
  onSetField,
  onBulkUpdate,
  onRenameGroup,
  onSubitemCount,
  groupMeta,
  onSaveGroups,
  hideEmptyGroups
}) => {
  const { canManageBoard, canEditTask } = useAuth();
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
  const [quickCreateGroup, setQuickCreateGroup] = useState(null);
  const [quickCreateTitle, setQuickCreateTitle] = useState('');
  const [emptyCreateTitle, setEmptyCreateTitle] = useState('');
  const [selectedTaskIds, setSelectedTaskIds] = useState([]);
  const [columnsOpen, setColumnsOpen] = useState(false);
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

  const startQuickCreate = (groupTitle) => {
    setQuickCreateGroup(groupTitle);
    setQuickCreateTitle('');
  };

  const submitQuickCreate = async (event, groupTitle) => {
    event.preventDefault();
    const title = quickCreateTitle.trim();
    if (!title) return;
    const placement = {};
    if (groupBy === 'groupTitle') placement.groupTitle = groupTitle;
    if (groupBy === 'status') placement.status = groupTitle;
    if (groupBy === 'priority') placement.priority = groupTitle;
    if (await onQuickCreate(title, placement)) setQuickCreateTitle('');
  };

  const addGroup = async () => {
    const name = window.prompt('Name of the new group')?.trim().slice(0, 80);
    if (!name) return;
    const known = allGroups();
    if (known.some((group) => group.title === name) ||
      await onSaveGroups([...known, { title: name, color: GROUP_COLORS[known.length % GROUP_COLORS.length] }])) startQuickCreate(name);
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
    ['assignees', 'Assigned To', ContactRound],
    ['status', 'Status', Check],
    ['dueDate', 'Date', CalendarDays],
    ['priority', 'Priority', Layers],
    ['timeSpent', 'Time tracked', AlignLeft],
    ['key', 'Task ID', AlignLeft]
  ];

  return (
    <div className="monday-board-layout">
      <section className="monday-board" aria-label="Task board">
        <div className="board-toolbar">
          <div className="board-toolbar-actions">
            <label className="board-person-filter">
              <ContactRound size={15} />
              <select aria-label="Filter board by contact" value={contactFilter} onChange={(event) => onFilterContact(event.target.value)}>
                <option value="">All contacts</option>
                {contacts.filter((contact) => contact.isActive).map((contact) => (
                  <option value={contact._id} key={contact._id}>{contact.fullName}</option>
                ))}
              </select>
            </label>
            {canManage && <button type="button" className="board-tool-button" onClick={() => setStatusesOpen(true)}><Palette size={15} /> Statuses</button>}
            <button type="button" className="board-tool-button" onClick={() => setColumnsOpen((open) => !open)}>
              <Columns3 size={15} /> Columns
            </button>
            <label className="board-sort-control">
              <span>Sort</span>
              <select value={sortBy} aria-label="Sort tasks" onChange={(event) => onChangeSort(event.target.value, sortOrder)}>
                <option value="createdAt">Created date</option>
                <option value="title">Task name</option>
                <option value="status">Status</option>
                <option value="priority">Priority</option>
                <option value="dueDate">Due date</option>
              </select>
              <button type="button" aria-label="Toggle sort direction" onClick={() => onChangeSort(sortBy, sortOrder === 'asc' ? 'desc' : 'asc')}>
                {sortOrder === 'asc' ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            </label>
            {columnsOpen && (
              <div className="board-columns-popover">
                <strong>Add or hide columns</strong>
                {addableColumns.map(([key, label, Icon]) => (
                  <label key={key}>
                    <input type="checkbox" checked={Boolean(visibleCols[key])} onChange={() => onToggleColumn(key)} />
                    <Icon size={14} /> {label}
                  </label>
                ))}
                {canManage && (
                  <BoardColumnManager
                    columns={customColumns}
                    selectedProject={projects.find((project) => project._id === selectedProjectId)}
                    onCreate={onCreateColumn}
                    onDelete={onDeleteColumn}
                  />
                )}
              </div>
            )}
          </div>
        </div>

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
            const columnCount = 3 + customColumns.length +
              ['assignees', 'status', 'priority', 'dueDate', 'timeSpent', 'key'].filter((key) => visibleCols[key]).length;
            return (
              <section className="board-group" style={{ '--group-color': LABEL_HEX[color] }} key={groupTitle}>
                <header className="board-group-header">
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
                  <span className="board-group-count">{groupTasks.length} {groupTasks.length === 1 ? 'task' : 'tasks'}</span>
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
                  {canManage && (
                    <button type="button" className="group-add-button" onClick={() => startQuickCreate(groupTitle)}>
                      <Plus size={15} /> Add task
                    </button>
                  )}
                </header>

                {!isCollapsed && (
                  <div className="board-table-scroll">
                    <table className="monday-data-table">
                      <thead>
                        <tr>
                          <th className="board-check-column"><input type="checkbox" aria-label={`Select all ${groupTitle} tasks`} checked={groupTasks.length > 0 && groupTasks.every((task) => selectedTaskIds.includes(task._id))} onChange={() => {
                            const ids = groupTasks.map((task) => task._id);
                            const allSelected = ids.every((id) => selectedTaskIds.includes(id));
                            setSelectedTaskIds((selected) => allSelected ? selected.filter((id) => !ids.includes(id)) : [...new Set([...selected, ...ids])]);
                          }} /></th>
                          <th className="board-task-column">Task</th>
                          {visibleCols.assignees && <th>Assigned To</th>}
                          {visibleCols.status && <th>Status</th>}
                          {visibleCols.priority && <th>Priority</th>}
                          {visibleCols.dueDate && <th>Date</th>}
                          {visibleCols.timeSpent && <th>Time</th>}
                          {visibleCols.key && <th>Task ID</th>}
                          {customColumns.map((column) => <th key={column.key}>{column.label}</th>)}
                          <th className="board-column-adder">
                            {canManage && <button type="button" aria-label="Add board column" onClick={() => setColumnsOpen((open) => !open)}><Plus size={16} /></button>}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {groupTasks.map((task) => {
                          const status = statusOf(task.status);
                          const assignedContact = task.assignedContact;
                          const popoverId = openPopover?.taskId === task._id ? openPopover.type : null;
                          return (
                            <React.Fragment key={task._id}>
                            <tr className={selectedTaskIds.includes(task._id) ? 'is-selected' : ''}>
                              <td className="board-check-column">
                                <input type="checkbox" checked={selectedTaskIds.includes(task._id)} aria-label={`Select ${task.title}`} onChange={() => toggleSelected(task._id)} />
                              </td>
                              <td className="board-task-column">
                                <div className="board-task-cell">
                                  {!task.parentTask && (
                                    <button
                                      type="button"
                                      className="board-subitem-toggle"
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
                                  {editingTaskId === task._id && canManage ? (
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
                                        if (canManage) {
                                          setEditingTaskId(task._id);
                                          setEditingTitle(task.title);
                                        } else {
                                          onOpenDetails(task, 'overview');
                                        }
                                      }}
                                      title={canManage ? 'Click to edit task title' : 'Open task details'}
                                    >{task.title}</button>
                                  )}
                                  <button type="button" className="board-updates-button" title="Open task updates" onClick={() => onOpenDetails(task, 'comments')}>
                                    <MessageSquare size={15} />
                                  </button>
                                  {canManage && onDeleteTask && (
                                    <button
                                      type="button"
                                      className="board-delete-button"
                                      title="Delete task"
                                      style={{
                                        background: 'none',
                                        border: 'none',
                                        color: '#94a3b8',
                                        cursor: 'pointer',
                                        padding: '4px',
                                        borderRadius: '4px',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        transition: 'color 0.15s, background-color 0.15s'
                                      }}
                                      onMouseEnter={(e) => {
                                        e.currentTarget.style.color = '#ef4444';
                                        e.currentTarget.style.backgroundColor = 'rgba(239, 68, 68, 0.1)';
                                      }}
                                      onMouseLeave={(e) => {
                                        e.currentTarget.style.color = '#94a3b8';
                                        e.currentTarget.style.backgroundColor = 'transparent';
                                      }}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onDeleteTask(task._id, task.title);
                                      }}
                                    >
                                      <Trash2 size={15} />
                                    </button>
                                  )}
                                </div>
                              </td>
                              {visibleCols.assignees && (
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
                              )}
                              {visibleCols.status && (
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
                              )}
                              {visibleCols.priority && <td className="board-priority-cell"><select className={`board-priority priority-${(task.priority || 'Medium').toLowerCase()}`} aria-label={`Priority of ${task.title}`} value={task.priority || 'Medium'} disabled={!canManage} onChange={(event) => void onUpdateTask(task, { priority: event.target.value })}>{PRIORITY_OPTIONS.map((option) => <option key={option}>{option}</option>)}</select></td>}
                              {visibleCols.dueDate && <td><label className="board-date-cell"><CalendarDays size={14} /><input type="date" aria-label={`Due date for ${task.title}`} value={task.dueDate ? task.dueDate.slice(0, 10) : ''} disabled={!canEditTask(task)} onChange={(event) => void onUpdateTask(task, { dueDate: event.target.value || null })} /></label></td>}
                              {visibleCols.timeSpent && <td className="board-muted-cell">{((task.totalTimeSpentMinutes || 0) / 60).toFixed(1)}h</td>}
                              {visibleCols.key && <td className="board-task-key">{task.taskKey}</td>}
                              {customColumns.map((column) => (
                                <td key={column.key}>
                                  <BoardCustomCell task={task} column={column} disabled={!canEditTask(task)} onSave={(value) => onSetField(task, column, value)} />
                                </td>
                              ))}
                              <td className="board-row-menu-cell"><button type="button" aria-label={`Open ${task.title} details`} onClick={() => onOpenDetails(task)}><ChevronRight size={16} /></button></td>
                            </tr>
                            {expandedTaskIds.includes(task._id) && (
                              <tr>
                                <td className="board-subitems-cell" colSpan={columnCount}>
                                  <SubitemRows task={task} contacts={contacts} onCountChange={onSubitemCount} />
                                </td>
                              </tr>
                            )}
                            </React.Fragment>
                          );
                        })}
                        {quickCreateGroup === groupTitle && (
                          <tr className="board-quick-create-row">
                            <td />
                            <td colSpan={columnCount - 1}>
                              <form onSubmit={(event) => submitQuickCreate(event, groupTitle)}>
                                <input autoFocus placeholder="Type a task name and press Enter" value={quickCreateTitle} onChange={(event) => setQuickCreateTitle(event.target.value)} />
                                <button type="submit" disabled={!quickCreateTitle.trim()}><Check size={15} /></button>
                                <button type="button" onClick={() => setQuickCreateGroup(null)}><X size={15} /></button>
                              </form>
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                    {canManage && quickCreateGroup !== groupTitle && (
                      <button type="button" className="board-add-task-row" onClick={() => startQuickCreate(groupTitle)}>
                        <Plus size={15} /> Add task
                      </button>
                    )}
                    <BoardGroupSummary tasks={groupTasks} columns={customColumns} />
                  </div>
                )}
              </section>
            );
          })}
          {canManage && groups.length === 0 && (
            <form
              className="board-empty-create"
              onSubmit={async (event) => {
                event.preventDefault();
                if (!emptyCreateTitle.trim()) return;
                if (await onQuickCreate(emptyCreateTitle.trim(), {})) setEmptyCreateTitle('');
              }}
            >
              <FolderKanban size={24} />
              <strong>No tasks on this board yet</strong>
              <span>Start with a task. You can assign people and set a due date from the board.</span>
              <div>
                <input
                  aria-label="New task title"
                  placeholder="Task name"
                  value={emptyCreateTitle}
                  onChange={(event) => setEmptyCreateTitle(event.target.value)}
                />
                <button type="submit" disabled={!emptyCreateTitle.trim()}><Plus size={15} /> Add task</button>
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

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import PageContainer from '../components/layout/PageContainer';
import Button from '../components/ui/Button';
import FormField from '../components/ui/FormField';
import Modal from '../components/ui/Modal';
import StatusBadge from '../components/ui/StatusBadge';
import EmptyState from '../components/ui/EmptyState';
import LoadingState from '../components/ui/LoadingState';
import ErrorState from '../components/ui/ErrorState';
import TaskDetailsModal from '../components/tasks/TaskDetailsModal';
import ContactFormModal from '../components/contacts/ContactFormModal';
import { useTimer } from '../context/timerContextDef';
import BoardViews from '../components/tasks/BoardViews';
import { isColumnShown, moveBeside } from '../utils/boardColumns';
import BoardActivity from '../components/tasks/BoardActivity';
import TaskBoard from '../components/tasks/TaskBoard';
import KanbanBoard from '../components/kanban/KanbanBoard';
import TimelineView from '../components/timeline/TimelineView';
import { taskService } from '../services/taskService';
import { socketService } from '../services/socket';
import { projectService } from '../services/projectService';
import BoardAccessModal from '../components/tasks/BoardAccessModal';
import { contactService } from '../services/contactService';
import { boardService } from '../services/boardService';
import { userService } from '../services/userService';
import { useToast } from '../hooks/useToast';
import { useAuth } from '../hooks/useAuth';
import { isTaskOverdue, formatDate } from '../utils/date';
import StatusOptions from '../components/ui/StatusOptions';
import { formatWhatsAppNumber } from '../utils/phone';
import {
  ListTodo,
  Plus,
  Search,
  Edit2,
  Eye,
  Download,
  RotateCcw,
  LayoutGrid,
  List,
  Calendar as CalendarIcon,
  History,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  Layers,
  Trash2,
  Users,
  CheckSquare,
  MoreHorizontal,
  SlidersHorizontal,
  ListFilter,
  Zap
} from 'lucide-react';

const DEFAULT_COLUMNS = {
  key: false,
  title: true,
  project: false,
  assignees: true,
  status: true,
  priority: true,
  dueDate: true,
  timeSpent: false,
  files: false,
  actions: true
};

const PAGE_SIZE = 100; // the most the server gives at once

const readColumns = () => {
  try {
    return JSON.parse(localStorage.getItem('pixx_task_visible_cols')) || DEFAULT_COLUMNS;
  } catch {
    return DEFAULT_COLUMNS;
  }
};

export const AllTasksPage = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const { user, canManageBoard, canEditTask, canEditBoard } = useAuth();
  const canManage = canManageBoard();
  const navigate = useNavigate();

  // Persistent View Preferences
  const [viewMode, setViewMode] = useState(() => {
    return localStorage.getItem('pixx_all_tasks_view_mode') || 'table';
  });

  const [visibleCols, setVisibleCols] = useState(readColumns);

  // Task Data & Pagination
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [totalTasks, setTotalTasks] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  // Filters
  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  // The board is part of the address, so the menu, links and the back button agree
  const projectFilter = searchParams.get('board') || '';
  const [groupMeta, setGroupMeta] = useState([]);
  const [columnLayout, setColumnLayout] = useState([]);
  const [isActivityOpen, setIsActivityOpen] = useState(false);
  const closeActivity = useCallback(() => setIsActivityOpen(false), []);
  const [contactFilter, setContactFilter] = useState('');
  const [dueDateFrom, setDueDateFrom] = useState('');
  const [dueDateTo, setDueDateTo] = useState('');
  const [dueFilter, setDueFilter] = useState('');
  const [groupBy, setGroupBy] = useState('groupTitle'); // 'none' | 'status' | 'priority' | 'groupTitle'

  // Sorting
  const [sortBy, setSortBy] = useState('position'); // 'position' is the order made by dragging
  const [sortOrder, setSortOrder] = useState('asc');

  // Metadata
  const [projects, setProjects] = useState([]);
  const [users, setUsers] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [columns, setColumns] = useState([]);
  const [contactSearch, setContactSearch] = useState('');
  const [isQuickContactOpen, setIsQuickContactOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Modals state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newItemRequest, setNewItemRequest] = useState(0);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [selectedTask, setSelectedTask] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [detailsTaskId, setDetailsTaskId] = useState(null);
  const [detailsInitialTab, setDetailsInitialTab] = useState('comments');
  const [isAccessOpen, setIsAccessOpen] = useState(false);
  // Phones show the board first; its tools open with two buttons
  const [phoneTools, setPhoneTools] = useState('');
  const [isSelecting, setIsSelecting] = useState(false);
  const [toolbarSlot, setToolbarSlot] = useState(null); // the board's own tools go in the same row
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const filterRef = useRef(null);
  useEffect(() => {
    if (!isFilterOpen) return undefined;
    const close = (event) => { if (!filterRef.current?.contains(event.target)) setIsFilterOpen(false); };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [isFilterOpen]);
  const togglePhoneTools = (tools) => setPhoneTools((current) => (current === tools ? '' : tools));
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);

  // Form Fields
  const [formTitle, setFormTitle] = useState('');
  const [creationRequestId, setCreationRequestId] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formProject, setFormProject] = useState('');
  const [assignee, setAssignee] = useState('');
  const [contactId, setContactId] = useState('');
  const [formStatus, setFormStatus] = useState('To Do');
  const [formPriority, setFormPriority] = useState('Medium');
  const [formStartDate, setFormStartDate] = useState('');
  const [formDueDate, setFormDueDate] = useState('');
  const [formError, setFormError] = useState('');

  // Saved views: the open one is part of the address, so it can be bookmarked and sent to others
  const viewId = searchParams.get('view') || '';
  const [views, setViews] = useState([]);
  const activeView = views.find((view) => view._id === viewId);
  const appliedViewRef = useRef('');
  const settings = {
    viewMode, groupBy, sortBy, sortOrder, due: dueFilter, search: search.trim(),
    status: statusFilter, priority: priorityFilter, contact: contactFilter, columns: visibleCols
  };
  const isViewChanged = Boolean(activeView) && Object.keys(settings).some((key) => (key === 'columns'
    ? Object.keys({ ...settings.columns, ...activeView.settings.columns }).some((column) =>
      isColumnShown(column, settings.columns) !== isColumnShown(column, activeView.settings.columns))
    : settings[key] !== activeView.settings[key]));

  useEffect(() => {
    let isCurrent = true;
    setViews([]);
    boardService.getViews(projectFilter)
      .then((res) => { if (isCurrent) setViews(res.data.views); })
      .catch(() => {});
    return () => { isCurrent = false; };
  }, [projectFilter]);

  useEffect(() => {
    if (viewId === appliedViewRef.current || (viewId && !activeView)) return;
    appliedViewRef.current = viewId;
    const next = activeView?.settings || {
      groupBy: 'groupTitle', sortBy: 'position', sortOrder: 'asc', due: '', search: '', status: '', priority: '', contact: '',
      columns: readColumns()
    };
    if (next.viewMode) setViewMode(next.viewMode);
    else setViewMode(localStorage.getItem('pixx_all_tasks_view_mode') || 'table');
    setGroupBy(next.groupBy);
    setSortBy(next.sortBy);
    setSortOrder(next.sortOrder);
    setDueFilter(next.due);
    setSearch(next.search);
    setStatusFilter(next.status);
    setPriorityFilter(next.priority);
    setContactFilter(next.contact);
    setVisibleCols(next.columns);
    setPage(1);
  }, [viewId, activeView]);

  const boardAddress = (view) => ({ ...(projectFilter ? { board: projectFilter } : {}), ...(view ? { view } : {}) });
  const handleCreateView = async (name, isShared) => {
    try {
      const { data } = await boardService.createView({ project: projectFilter || null, name, isShared, settings });
      setViews((current) => [...current, data.view]);
      setSearchParams(boardAddress(data.view._id));
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not save the view.');
      return false;
    }
  };
  const handleUpdateView = async (view, changes) => {
    try {
      const { data } = await boardService.updateView(view._id, changes);
      setViews((current) => current.map((item) => (item._id === view._id ? data.view : item)));
      toast.success('View saved.');
    } catch (err) {
      toast.error(err.message || 'Could not save the view.');
    }
  };
  const handleDeleteView = async (view) => {
    try {
      await boardService.deleteView(view._id);
      setSearchParams(boardAddress());
      setViews((current) => current.filter((item) => item._id !== view._id));
    } catch (err) {
      toast.error(err.message || 'Could not delete the view.');
    }
  };

  // Save view preference
  const handleViewModeChange = (mode) => {
    setViewMode(mode);
    if (viewId) setSearchParams(projectFilter ? { board: projectFilter } : {});
    localStorage.setItem('pixx_all_tasks_view_mode', mode);
  };

  const toggleColumn = (col) => {
    const updated = { ...visibleCols, [col]: !isColumnShown(col, visibleCols) };
    setVisibleCols(updated);
    // Inside a saved view the choice belongs to that view
    if (!activeView) localStorage.setItem('pixx_task_visible_cols', JSON.stringify(updated));
  };

  const handleOpenDetails = (task, initialTab = 'comments') => {
    setDetailsTaskId(task._id);
    setDetailsInitialTab(initialTab);
    setIsDetailsOpen(true);
  };

  const handleBoardTaskUpdate = async (task, changes) => {
    const previousTasks = tasks;
    setTasks((current) => current.map((item) =>
      item._id === task._id ? { ...item, ...changes } : item
    ));
    try {
      if (changes.status) {
        await taskService.changeStatus(task._id, changes.status);
      } else {
        await taskService.updateTask(task._id, changes);
      }
      await fetchTasks({ quiet: true });
    } catch (err) {
      setTasks(previousTasks);
      toast.error(err.message || 'Could not update task.');
    }
  };

  const handleBoardQuickCreate = async (title, placement, afterId) => {
    try {
      const created = await taskService.createTask({
        title,
        project: projectFilter || undefined,
        assignee: null,
        idempotencyKey: globalThis.crypto.randomUUID(),
        ...placement
      });
      if (afterId && sortBy === 'position') {
        // The item exists now; only its place on the board would be different
        await boardService.moveTask(created.data.task._id, { changes: {}, anchorId: afterId, side: 'after' }).catch(() => {});
      }
      await fetchTasks({ quiet: true });
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not add the item.');
      return false;
    }
  };

  const handleSetField = async (task, column, value) => {
    const withValue = (fields = [], next) => [...fields.filter((field) => field.key !== column.key), { key: column.key, label: column.label, type: column.type, value: next }];
    const previous = task.customFields?.find((field) => field.key === column.key)?.value ?? null;
    const show = (next) => setTasks((current) => current.map((item) =>
      item._id === task._id ? { ...item, customFields: withValue(item.customFields, next) } : item));
    show(value);
    try {
      await boardService.setField(task._id, column.key, value);
    } catch (err) {
      show(previous);
      toast.error(err.message || 'Could not save this cell.');
    }
  };

  const handleCreateColumn = async (column) => {
    try {
      const res = await boardService.createColumn(column);
      setColumns((current) => [...current, res.data.column]);
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not add the column.');
      return false;
    }
  };

  const handleSetColumnAlerts = async (column, alertDays) => {
    try {
      const res = await boardService.setColumnAlerts(column._id, alertDays);
      setColumns((current) => current.map((item) => (item._id === column._id ? res.data.column : item)));
      toast.success(alertDays.length ? `Alerts for ${column.label} are on.` : `Alerts for ${column.label} are off.`);
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not save the alerts.');
      return false;
    }
  };

  const handleDeleteColumn = async (column) => {
    if (!window.confirm(`Delete the column "${column.label}"? Its values on every task will be permanently deleted.`)) return;
    try {
      await boardService.deleteColumn(column._id);
      setColumns((current) => current.filter((item) => item._id !== column._id));
    } catch (err) {
      toast.error(err.message || 'Could not delete the column.');
    }
  };

  const handleBulkUpdate = async (ids, changes) => {
    try {
      const { data } = await boardService.bulkUpdate(ids, changes);
      if (data.failed.length) toast.error(`${data.updated} updated, ${data.failed.length} failed: ${data.failed[0].message}`);
      else if (changes.isArchived) {
        toast.undo(`${data.updated} ${data.updated === 1 ? 'task' : 'tasks'} moved to the trash.`, () => handleBulkUpdate(ids, { isArchived: false }));
      } else toast.success(`${data.updated} ${data.updated === 1 ? 'task' : 'tasks'} updated.`);
      await fetchTasks({ quiet: true });
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not update the selected tasks.');
      return false;
    }
  };

  const loadGroups = useCallback(() => boardService.getGroups(projectFilter)
    .then((res) => { setGroupMeta(res.data.groups); setColumnLayout(res.data.columns || []); })
    .catch(() => { setGroupMeta([]); setColumnLayout([]); }), [projectFilter]);
  useEffect(() => { loadGroups(); setPage(1); }, [loadGroups]);

  const handleSaveGroups = async (groups) => {
    const previous = groupMeta;
    setGroupMeta(groups);
    try {
      await boardService.saveGroups(projectFilter, groups);
      return true;
    } catch (err) {
      setGroupMeta(previous);
      toast.error(err.message || 'Could not save the groups.');
      return false;
    }
  };

  const handleSaveLayout = async (layout) => {
    const previous = columnLayout;
    setColumnLayout(layout);
    try {
      await boardService.saveLayout(projectFilter, layout);
      return true;
    } catch (err) {
      setColumnLayout(previous);
      toast.error(err.message || 'Could not save the columns.');
      return false;
    }
  };

  // Moves are sent one after the other, because each place depends on the one before
  const moveQueueRef = useRef(Promise.resolve());
  const handleMoveTask = (task, changes, place) => {
    const isBoardOrder = sortBy === 'position';
    if (!changes && !isBoardOrder) {
      toast.info('Choose Sort: Board order to arrange tasks by hand.');
      return;
    }
    const target = isBoardOrder ? place : null;
    if (!changes && !target) return;
    setTasks((current) => {
      const moved = { ...current.find((item) => item._id === task._id), ...changes };
      const list = current.map((item) => (item._id === task._id ? moved : item));
      return target ? moveBeside(list, (item) => item === moved, (item) => item._id === target.anchorId, target.side) : list;
    });
    moveQueueRef.current = moveQueueRef.current.then(async () => {
      try {
        await boardService.moveTask(task._id, { changes: changes || {}, ...target });
      } catch (err) {
        toast.error(err.message || 'Could not move the task.');
        await fetchTasks({ quiet: true });
      }
    });
  };

  const handleFileAdded = (task, attachment) => setTasks((current) => current.map((item) =>
    (item._id === task._id ? { ...item, attachments: [...(item.attachments || []), attachment] } : item)));

  const handleRenameGroup = async (from, to) => {
    try {
      await boardService.renameGroup(from, to, projectFilter);
      await Promise.all([fetchTasks({ quiet: true }), loadGroups()]);
      return true;
    } catch (err) {
      toast.error(err.message || 'Could not rename the group.');
      return false;
    }
  };

  const handleSubitemCount = (taskId, subitems) => setTasks((current) =>
    current.map((item) => (item._id === taskId ? { ...item, subitems } : item)));

  // Fetch Tasks with Server-side Pagination & Filters
  // A quiet refresh keeps the board, its open rows and the typing position on screen.
  const fetchRef = useRef(0);
  const fetchTasks = useCallback(async ({ quiet = false } = {}) => {
    // A slow answer to older filters must not replace a newer one
    fetchRef.current += 1;
    const request = fetchRef.current;
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const isWholeBoard = Boolean(projectFilter);
      const query = {
        limit: isWholeBoard || viewMode === 'kanban' || viewMode === 'timeline' ? PAGE_SIZE : limit,
        search: search.trim() || undefined,
        // A search also finds matching subitems
        topLevel: search.trim() ? undefined : true,
        status: statusFilter || undefined,
        priority: priorityFilter || undefined,
        project: projectFilter || undefined,
        contactId: contactFilter || undefined,
        dueDateFrom: dueDateFrom || undefined,
        dueDateTo: dueDateTo || undefined,
        dueFilter: dueFilter || undefined,
        sortBy,
        sortOrder
      };
      const res = await taskService.getTasks({ ...query, page: isWholeBoard ? 1 : page });
      // A board is shown whole, so every group has all of its items
      const more = isWholeBoard ? Math.max(0, (res.data.pagination?.pages || 1) - 1) : 0;
      const others = await Promise.all(Array.from({ length: more }, (_, index) => taskService.getTasks({ ...query, page: index + 2 })));

      if (request !== fetchRef.current) return;
      const found = [res, ...others].flatMap((part) => part.data.tasks || []);
      // An item that moved between two pages meanwhile must not show twice
      setTasks([...new Map(found.map((task) => [task._id, task])).values()]);
      if (res.data.pagination) {
        setTotalTasks(res.data.pagination.total);
        setTotalPages(res.data.pagination.pages);
      }
    } catch (err) {
      if (request === fetchRef.current) setError(err.message || 'Failed to load tasks.');
    } finally {
      if (request === fetchRef.current) setLoading(false);
    }
  }, [page, limit, viewMode, search, statusFilter, priorityFilter, projectFilter, contactFilter, dueDateFrom, dueDateTo, dueFilter, sortBy, sortOrder]);

  // Load project metadata
  useEffect(() => {
    projectService
      .getProjects({ limit: 100 })
      .then((res) => setProjects(res.data.projects || []))
      .catch(() => {});
    contactService
      .getContacts({ status: 'all' })
      .then((res) => setContacts(res.data.contacts || []))
      .catch((err) => toast.error(err.message || 'Could not load contacts.'));
    userService
      .getUsers({ status: 'active' })
      .then((res) => setUsers(res.data.users || []))
      .catch(() => {});
    boardService
      .getColumns()
      .then(async (res) => {
        const shared = res.data.columns || [];
        setColumns(shared);
        // Columns used to live only in this browser: share them once with the whole team.
        const local = JSON.parse(localStorage.getItem('pixx_task_custom_columns') || '[]');
        if (!canManage || !local.length) return;
        for (const column of local.filter((item) => !shared.some((existing) => existing.key === item.key))) {
          const created = await boardService.createColumn(column).catch((err) => { if (err.status === 409) return null; throw err; });
          if (created) setColumns((current) => [...current, created.data.column]);
        }
        localStorage.removeItem('pixx_task_custom_columns');
      })
      .catch(() => {});
  }, [toast, canManage]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  useEffect(() => {
    const socket = socketService.connect();
    if (!socket) return;

    const handleTaskUpdate = (payload) => {
      const updatedTask = payload?.task;
      const taskId = updatedTask?._id || payload?.taskId;
      if (!taskId) return;
      if (payload.type === 'ARCHIVED') {
        setTasks((current) => current.filter((task) => task._id !== taskId));
        return;
      }
      setTasks((current) => current.map((task) =>
        task._id === taskId
          ? { ...task, ...(updatedTask || {}), ...(payload.status ? { status: payload.status } : {}) }
          : task
      ));
    };

    const handleIncomingTask = (task) => {
      if (!task?._id || task.parentTask) return;
      if (!canManage) {
        // The list from the server also says what a member may do with the new task
        void fetchTasks({ quiet: true });
        return;
      }

      const createdProjectId = task.project?._id || task.project;
      if (projectFilter && createdProjectId && createdProjectId.toString() !== projectFilter.toString()) {
        return;
      }

      setTasks((prev) => {
        if (prev.some((t) => t._id === task._id)) return prev;
        return [task, ...prev];
      });
    };

    socket.on('task:updated', handleTaskUpdate);
    socket.on('task:created', handleIncomingTask);
    socket.on('task:new', handleIncomingTask);

    return () => {
      socket.off('task:updated', handleTaskUpdate);
      socket.off('task:created', handleIncomingTask);
      socket.off('task:new', handleIncomingTask);
    };
  }, [projectFilter, canManage, fetchTasks]);

  const { lastStopped } = useTimer();
  useEffect(() => {
    if (lastStopped) {
      setTasks((current) => current.map((item) => (item._id === lastStopped.taskId
        ? { ...item, totalTimeSpentMinutes: lastStopped.totalTimeSpentMinutes }
        : item)));
    }
  }, [lastStopped]);

  // Alerts and emails link straight to a task
  const linkedTaskId = searchParams.get('task');
  const linkedTab = searchParams.get('tab') === 'comments' ? 'comments' : 'overview';
  const shownTaskId = linkedTaskId || detailsTaskId;
  const closeDetails = () => {
    setIsDetailsOpen(false);
    setDetailsTaskId(null);
    if (linkedTaskId) setSearchParams(boardAddress(viewId), { replace: true });
  };

  /** The next or previous item, in the order the board shows them. */
  const stepDetails = (step) => {
    const shown = [...document.querySelectorAll('tr[data-task]')].map((row) => row.dataset.task);
    const next = shown[shown.indexOf(shownTaskId) + step];
    if (!shown.includes(shownTaskId) || !next) return;
    if (linkedTaskId) setSearchParams(boardAddress(viewId), { replace: true });
    handleOpenDetails({ _id: next });
  };

  // Clear all filters
  const handleClearFilters = () => {
    setSearch('');
    setStatusFilter('');
    setPriorityFilter('');
    setContactFilter('');
    setDueDateFrom('');
    setDueDateTo('');
    setDueFilter('');
    setGroupBy('groupTitle');
    setPage(1);
    setSearchParams(boardAddress(viewId));
  };

  const board = projects.find((project) => project._id === projectFilter);
  const boardName = board?.name || (projectFilter ? 'Board' : 'All boards');
  const hasActiveFilters = Boolean(
    search || statusFilter || priorityFilter || contactFilter || dueDateFrom || dueDateTo || dueFilter || groupBy !== 'groupTitle'
  );

  // Fast Kanban status transition with rollback
  const handleKanbanStatusChange = async (taskId, newStatus) => {
    const task = tasks.find((item) => item._id === taskId);
    if (!task || !canEditTask(task)) return;
    const originalTasks = [...tasks];
    setTasks((prev) =>
      prev.map((t) => (t._id === taskId ? { ...t, status: newStatus } : t))
    );

    try {
      await taskService.changeStatus(taskId, newStatus);
      toast.success(`Task moved to ${newStatus}.`);
    } catch (err) {
      setTasks(originalTasks);
      toast.error(err.message || 'Failed to update status. Reverting change.');
    }
  };

  // CSV Export
  const handleExportCsv = async () => {
    setExporting(true);
    try {
      await taskService.exportCsv({
        search: search.trim() || undefined,
        status: statusFilter || undefined,
        priority: priorityFilter || undefined,
        project: projectFilter || undefined,
        contactId: contactFilter || undefined,
        dueDateFrom: dueDateFrom || undefined,
        dueDateTo: dueDateTo || undefined,
        dueFilter: dueFilter || undefined
      });
      toast.success('Tasks exported to CSV successfully.');
    } catch (err) {
      toast.error(err.message || 'Failed to export CSV.');
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteTask = async (taskId, taskTitle = 'this task') => {
    if (!canManage) {
      toast.error('Only managers or admins can delete tasks.');
      return;
    }
    const confirmed = window.confirm(`Are you sure you want to delete "${taskTitle}"? You can bring it back from the trash.`);
    if (!confirmed) return;

    try {
      await taskService.deleteTask(taskId);
      setTasks((prev) => prev.filter((t) => t._id !== taskId));
      setTotalTasks((prev) => Math.max(0, prev - 1));
      toast.undo('Task moved to the trash.', async () => {
        try {
          await taskService.archiveTask(taskId, false);
          await fetchTasks({ quiet: true });
        } catch (undoError) {
          toast.error(undoError.message || 'Could not bring it back.');
        }
      });
      if (detailsTaskId === taskId) {
        setIsDetailsOpen(false);
        setDetailsTaskId(null);
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || 'Failed to delete task.');
    }
  };

  // Form Reset & Open Handlers
  const resetForm = () => {
    setCreationRequestId(globalThis.crypto.randomUUID());
    setFormTitle('');
    setFormDesc('');
    setFormProject(projectFilter);
    setAssignee('');
    setContactId('');
    setContactSearch('');
    setFormStatus('To Do');
    setFormPriority('Medium');
    setFormStartDate('');
    setFormDueDate('');
    setFormError('');
  };

  const handleOpenCreate = () => {
    if (viewMode === 'table') {
      setNewItemRequest((current) => current + 1);
      return;
    }
    resetForm();
    setIsCreateModalOpen(true);
  };

  const handleOpenEdit = (task) => {
    setSelectedTask(task);
    setFormTitle(task.title);
    setFormDesc(task.description || '');
    setFormProject(task.project?._id || task.project);
    const existingAssignee = task.assignees?.[0]?._id || task.assignees?.[0] || task.assignee?._id || task.assignee || '';
    setAssignee(existingAssignee);
    setContactId(task.assignedContact?._id || task.assignedContact || '');
    setContactSearch('');
    setFormStatus(task.status);
    setFormPriority(task.priority);
    setFormStartDate(task.startDate ? task.startDate.split('T')[0] : '');
    setFormDueDate(task.dueDate ? task.dueDate.split('T')[0] : '');
    setFormError('');
    setIsEditModalOpen(true);
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    setFormError('');

    if (!formTitle.trim()) {
      setFormError('Give the item a name.');
      return;
    }

    setSubmitting(true);
    try {
      await taskService.createTask({
        title: formTitle.trim(),
        description: formDesc.trim(),
        project: formProject || undefined,
        assignee: assignee || null,
        contactId: contactId || null,
        idempotencyKey: creationRequestId,
        status: formStatus,
        priority: formPriority,
        startDate: formStartDate || null,
        dueDate: formDueDate || null
      });

      toast.success('Item added.');
      setIsCreateModalOpen(false);
      resetForm();
      fetchTasks();
    } catch (err) {
      setFormError(err.message || 'Failed to create task.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    setFormError('');

    if (!formTitle.trim()) {
      setFormError('Task title is required.');
      return;
    }

    setSubmitting(true);
    try {
      await taskService.updateTask(selectedTask._id, {
        title: formTitle.trim(),
        description: formDesc.trim(),
        assignee: assignee || null,
        contactId: contactId || null,
        status: formStatus,
        priority: formPriority,
        startDate: formStartDate || null,
        dueDate: formDueDate || null
      });

      toast.success('Task updated successfully.');
      setIsEditModalOpen(false);
      fetchTasks();
    } catch (err) {
      setFormError(err.message || 'Failed to update task.');
    } finally {
      setSubmitting(false);
    }
  };

  const filterCount = [statusFilter, priorityFilter, dueFilter].filter(Boolean).length;

  return (
    <PageContainer
      title={boardName}
      className={`board-page is-${viewMode} ${phoneTools ? `shows-${phoneTools}` : ''} ${isSelecting ? 'is-selecting' : ''}`}
      actions={
        <>
        <div className="phone-tools mobile-only">
          <button type="button" className={hasActiveFilters ? 'is-on' : ''} aria-label="Search and filter" aria-expanded={phoneTools === 'filters'} onClick={() => togglePhoneTools('filters')}><SlidersHorizontal size={20} /></button>
          <button type="button" aria-label="More board options" aria-expanded={phoneTools === 'more'} onClick={() => togglePhoneTools('more')}><MoreHorizontal size={20} /></button>
        </div>
        <div className="workspace-top-bar">
          {canManage && viewMode === 'table' && (
            <Button variant="secondary" size="sm" className="phone-select" aria-pressed={isSelecting} onClick={() => setIsSelecting(!isSelecting)}>
              <CheckSquare size={15} /> {isSelecting ? 'Stop selecting' : 'Select or move'}
            </Button>
          )}
          {canManage && board && (
            <Button variant="secondary" size="sm" onClick={() => setIsAccessOpen(true)}>
              <Users size={15} /> People
            </Button>
          )}
          {canManage && (
            <Button variant="secondary" size="sm" onClick={() => setIsActivityOpen(true)}>
              <History size={15} /> Activity log
            </Button>
          )}

          {canManage && (
            <Button variant="secondary" size="sm" onClick={() => navigate(`/automations${projectFilter ? `?board=${projectFilter}` : ''}`)}>
              <Zap size={15} /> Automate
            </Button>
          )}

          {/* Export CSV */}
          <Button
            variant="secondary"
            size="sm"
            isLoading={exporting}
            onClick={handleExportCsv}
            title="Export filtered tasks to CSV"
          >
            <Download size={15} /> Export CSV
          </Button>

        </div>
        </>
      }
    >
      <div className="board-tabs" role="group" aria-label="Board view">
        {[['table', 'Main table', List], ['kanban', 'Kanban', LayoutGrid], ['timeline', 'Timeline', CalendarIcon]].map(([mode, label, Icon]) => (
          <button type="button" key={mode} className={!activeView && viewMode === mode ? 'active' : ''} aria-pressed={!activeView && viewMode === mode} onClick={() => handleViewModeChange(mode)}>
            <Icon size={15} /> {label}
          </button>
        ))}
        <BoardViews
          views={views}
          activeId={viewId}
          isChanged={isViewChanged}
          canShare={canManage}
          userId={user?._id}
          onOpen={(view) => setSearchParams(boardAddress(view._id))}
          onCreate={handleCreateView}
          onUpdate={handleUpdateView}
          onDelete={handleDeleteView}
          onSaveChanges={() => handleUpdateView(activeView, { settings })}
        />
      </div>

      {isAccessOpen && board && <BoardAccessModal key={board._id} board={board} onClose={() => setIsAccessOpen(false)} />}

      {isActivityOpen && (
        <BoardActivity
          key={projectFilter}
          boardId={projectFilter}
          boardName={boardName}
          onClose={closeActivity}
          onChanged={() => fetchTasks({ quiet: true })}
        />
      )}

      <div className="workspace-toolbar">
        {canManage && (
          <Button variant="primary" size="sm" className="board-new-item" onClick={handleOpenCreate}>
            <Plus size={16} /> <span className="new-item-word">New item</span>
          </Button>
        )}
        <div className="toolbar-search-wrap">
          <Search size={16} className="search-icon" />
          <input
            type="text"
            className="search-input"
            placeholder="Search"
            aria-label="Search this board"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>

        <div className="board-toolbar-slot" ref={setToolbarSlot} />

        <div className="toolbar-filters-wrap">
          <span className="tool-filter" ref={filterRef}>
            <button type="button" className={`board-tool ${filterCount ? 'is-on' : ''}`} aria-expanded={isFilterOpen} onClick={() => setIsFilterOpen((open) => !open)}>
              <ListFilter size={16} /> Filter{filterCount > 0 && ` / ${filterCount}`}
            </button>
            {isFilterOpen && (
              <div className="board-columns-popover board-filter-popover">
                <strong>Filter this board</strong>
                <button type="button" className="sheet-done mobile-only" onClick={() => setIsFilterOpen(false)}>Done</button>
                <label>
                  <span>Status</span>
                  <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
                    <option value="">Any status</option>
                    <StatusOptions current={statusFilter} />
                  </select>
                </label>
                <label>
                  <span>Priority</span>
                  <select value={priorityFilter} onChange={(e) => { setPriorityFilter(e.target.value); setPage(1); }}>
                    <option value="">Any priority</option>
                    {['Low', 'Medium', 'High', 'Urgent'].map((option) => <option key={option}>{option}</option>)}
                  </select>
                </label>
                <label>
                  <span>Date</span>
                  <select value={dueFilter} onChange={(e) => { setDueFilter(e.target.value); setPage(1); }}>
                    <option value="">Any date</option>
                    <option value="overdue">Overdue</option>
                    <option value="today">Due today</option>
                    <option value="week">Next 7 days</option>
                    <option value="none">No date</option>
                  </select>
                </label>
              </div>
            )}
          </span>

          {viewMode === 'table' && (
            <label className={`board-tool tool-group ${groupBy !== 'groupTitle' ? 'is-on' : ''}`}>
              <Layers size={16} /> <span>Group by{{ status: ': Status', priority: ': Priority', none: ': None' }[groupBy]}</span>
              <select value={groupBy} onChange={(e) => setGroupBy(e.target.value)} aria-label="Group items by">
                <option value="groupTitle">Board groups</option>
                <option value="status">Status</option>
                <option value="priority">Priority</option>
                <option value="none">No groups</option>
              </select>
            </label>
          )}

          {/* Clear Filters Action */}
          {hasActiveFilters && (
            <Button
              variant="secondary"
              size="sm"
              onClick={handleClearFilters}
              title="Clear all active filters"
            >
              <RotateCcw size={14} /> Clear
            </Button>
          )}
        </div>
      </div>

      {/* Main Content Area depending on ViewMode */}
      {loading ? (
        <LoadingState message="Loading tasks..." />
      ) : error ? (
        <ErrorState message={error} onRetry={fetchTasks} />
      ) : tasks.length === 0 && viewMode !== 'table' ? (
        <EmptyState
          icon={ListTodo}
          title="No Tasks Found"
          description={
            hasActiveFilters
              ? 'No deliverables match your applied search and filter criteria. Try clearing some filters.'
              : 'No tasks have been created in your workspace yet. Click "New Task" above to get started.'
          }
          action={
            hasActiveFilters ? (
              <Button variant="secondary" size="sm" onClick={handleClearFilters}>
                Clear Active Filters
              </Button>
            ) : canManage ? (
              <Button variant="primary" size="sm" onClick={handleOpenCreate}>
                <Plus size={16} /> Create First Task
              </Button>
            ) : null
          }
        />
      ) : viewMode === 'kanban' ? (
        <KanbanBoard
          tasks={tasks}
          onStatusChange={handleKanbanStatusChange}
          onSelectTask={handleOpenDetails}
          onDeleteTask={handleDeleteTask}
          loading={loading}
        />
      ) : viewMode === 'timeline' ? (
        <TimelineView
          tasks={tasks}
          groupMeta={groupMeta}
          onSelectTask={handleOpenDetails}
          onDateChange={handleBoardTaskUpdate}
          canEdit={canEditTask}
        />
      ) : viewMode === 'table' ? (
        <div className="workspace-table-container">
          <TaskBoard
            tasks={tasks}
            projects={projects}
            contacts={contacts}
            groupBy={groupBy}
            visibleCols={visibleCols}
            onToggleColumn={toggleColumn}
            onOpenDetails={handleOpenDetails}
            onUpdateTask={handleBoardTaskUpdate}
            canAdd={canEditBoard(board)}
            onQuickCreate={handleBoardQuickCreate}
            newItemRequest={newItemRequest}
            toolbarSlot={toolbarSlot}
            openTaskId={linkedTaskId || isDetailsOpen ? shownTaskId : null}
            isOnePage={!projectFilter && totalPages > 1}
            onDeleteTask={handleDeleteTask}
            columns={columns.filter((column) => !column.project || column.project === projectFilter)}
            onCreateColumn={handleCreateColumn}
            onSetColumnAlerts={handleSetColumnAlerts}
            onDeleteColumn={handleDeleteColumn}
            onSetField={handleSetField}
            onBulkUpdate={handleBulkUpdate}
            onRenameGroup={handleRenameGroup}
            columnLayout={columnLayout}
            onSaveLayout={handleSaveLayout}
            onMoveTask={handleMoveTask}
            onFileAdded={handleFileAdded}
            groupMeta={groupMeta}
            onSaveGroups={handleSaveGroups}
            hideEmptyGroups={hasActiveFilters}
            onSubitemCount={handleSubitemCount}
            selectedProjectId={projectFilter}
            contactFilter={contactFilter}
            onFilterContact={(assignedContactId) => {
              setContactFilter(assignedContactId);
              setPage(1);
            }}
            sortBy={sortBy}
            sortOrder={sortOrder}
            onChangeSort={(field, order) => {
              setSortBy(field);
              setSortOrder(order);
            }}
          />
          {!projectFilter && <div className="pagination-bar">
            <div className="pagination-info">
              Showing <span>{totalTasks === 0 ? 0 : (page - 1) * limit + 1}</span>–<span>{Math.min(page * limit, totalTasks)}</span> of{' '}
              <span>{totalTasks}</span> tasks
            </div>
            <div className="pagination-actions">
              <label className="limit-selector">
                Per page:
                <select value={limit} onChange={(event) => { setLimit(Number(event.target.value)); setPage(1); }}>
                  <option value={10}>10</option>
                  <option value={20}>20</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </label>
              <div className="page-nav-btns">
                <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  <ChevronLeft size={16} /> Prev
                </Button>
                <span className="current-page-tag">{page} / {totalPages}</span>
                <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
                  Next <ChevronRight size={16} />
                </Button>
              </div>
            </div>
          </div>}
        </div>
      ) : (
        /* VIEW: TABLE (With optional grouping and server-side pagination) */
        <div className="workspace-table-container">
          {groupedTasks ? (
            Object.entries(groupedTasks).map(([groupTitle, groupItems]) => (
              <div key={groupTitle} className="task-group-section">
                <div className="task-group-header">
                  <Layers size={16} />
                  <h3>{groupTitle}</h3>
                  <span className="task-group-count">{groupItems.length}</span>
                </div>
                <div className="table-responsive">
                  <table className="data-table">
                    <thead>
                      <tr>
                        {visibleCols.key && <th>Key</th>}
                        {visibleCols.title && <th>Title</th>}
                        {visibleCols.project && <th>Project</th>}
                        {visibleCols.assignees && <th>Assigned To</th>}
                        {visibleCols.status && <th>Status</th>}
                        {visibleCols.priority && <th>Priority</th>}
                        {visibleCols.dueDate && <th>Due Date</th>}
                        {visibleCols.timeSpent && <th>Time</th>}
                        {visibleCols.actions && <th className="text-right">Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {groupItems.map((task) => (
                        <TaskRow
                          key={task._id}
                          task={task}
                          visibleCols={visibleCols}
                          onOpenDetails={handleOpenDetails}
                          onOpenEdit={handleOpenEdit}
                          canManage={canManage}
                          onDeleteTask={handleDeleteTask}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          ) : (
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    {visibleCols.key && (
                      <th
                        className="cursor-pointer"
                        onClick={() => {
                          setSortBy('taskKey');
                          setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
                        }}
                      >
                        <div className="th-sortable">
                          <span>Key</span>
                          <ArrowUpDown size={13} />
                        </div>
                      </th>
                    )}
                    {visibleCols.title && (
                      <th
                        className="cursor-pointer"
                        onClick={() => {
                          setSortBy('title');
                          setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
                        }}
                      >
                        <div className="th-sortable">
                          <span>Title</span>
                          <ArrowUpDown size={13} />
                        </div>
                      </th>
                    )}
                    {visibleCols.project && <th>Project</th>}
                    {visibleCols.assignees && <th>Assigned To</th>}
                    {visibleCols.status && (
                      <th
                        className="cursor-pointer"
                        onClick={() => {
                          setSortBy('status');
                          setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
                        }}
                      >
                        <div className="th-sortable">
                          <span>Status</span>
                          <ArrowUpDown size={13} />
                        </div>
                      </th>
                    )}
                    {visibleCols.priority && (
                      <th
                        className="cursor-pointer"
                        onClick={() => {
                          setSortBy('priority');
                          setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
                        }}
                      >
                        <div className="th-sortable">
                          <span>Priority</span>
                          <ArrowUpDown size={13} />
                        </div>
                      </th>
                    )}
                    {visibleCols.dueDate && (
                      <th
                        className="cursor-pointer"
                        onClick={() => {
                          setSortBy('dueDate');
                          setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
                        }}
                      >
                        <div className="th-sortable">
                          <span>Due Date</span>
                          <ArrowUpDown size={13} />
                        </div>
                      </th>
                    )}
                    {visibleCols.timeSpent && <th>Logged Time</th>}
                    {visibleCols.actions && <th className="text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((task) => (
                    <TaskRow
                      key={task._id}
                      task={task}
                      visibleCols={visibleCols}
                      onOpenDetails={handleOpenDetails}
                      onOpenEdit={handleOpenEdit}
                      canManage={canManage}
                      onDeleteTask={handleDeleteTask}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination Controls */}
          <div className="pagination-bar">
            <div className="pagination-info">
              Showing <span>{(page - 1) * limit + 1}</span>–<span>{Math.min(page * limit, totalTasks)}</span> of{' '}
              <span>{totalTasks}</span> deliverables
            </div>

            <div className="pagination-actions">
              <label className="limit-selector">
                Per page:
                <select
                  value={limit}
                  onChange={(e) => {
                    setLimit(Number(e.target.value));
                    setPage(1);
                  }}
                >
                  <option value={10}>10</option>
                  <option value={20}>20</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </label>

              <div className="page-nav-btns">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  <ChevronLeft size={16} /> Prev
                </Button>
                <span className="current-page-tag">
                  {page} / {totalPages}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage(page + 1)}
                >
                  Next <ChevronRight size={16} />
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Task Details Modal */}
      <TaskDetailsModal
        isOpen={Boolean(linkedTaskId) || isDetailsOpen}
        taskId={shownTaskId}
        initialTab={linkedTaskId ? linkedTab : detailsInitialTab}
        onClose={closeDetails}
        onStep={viewMode === 'table' ? stepDetails : undefined}
        onTaskUpdated={() => fetchTasks({ quiet: true })}
        onTaskDeleted={(deletedId) => {
          setTasks((prev) => prev.filter((t) => t._id !== deletedId));
          setTotalTasks((prev) => Math.max(0, prev - 1));
        }}
      />

      {/* Create Task Modal */}
      {canManage && <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="New item"
      >
        <form onSubmit={handleCreateSubmit} className="form-stack">
          {formError && <div className="form-error-banner">{formError}</div>}

          <FormField label="Item name" required>
            <input
              type="text"
              autoFocus
              className="input-field"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              required
            />
          </FormField>


          <FormField label="Person">
            <select className="input-field" value={contactId} onChange={(e) => setContactId(e.target.value)}>
              <option value="">Nobody yet</option>
              {contacts.filter((contact) => contact.isActive).map((contact) => <option key={contact._id} value={contact._id}>{contact.fullName}</option>)}
            </select>
          </FormField>

          <div className="form-grid-2">
            <FormField label="Status">
              <select className="input-field" value={formStatus} onChange={(e) => setFormStatus(e.target.value)}>
                <StatusOptions current={formStatus} />
              </select>
            </FormField>
            <FormField label="Date">
              <input type="date" className="input-field" value={formDueDate} onChange={(e) => setFormDueDate(e.target.value)} />
            </FormField>
          </div>

          <div className="modal-actions-footer">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsCreateModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={submitting}>
              Add item
            </Button>
          </div>
        </form>
      </Modal>}

      <ContactFormModal
        isOpen={isQuickContactOpen}
        compact
        onClose={() => setIsQuickContactOpen(false)}
        onSaved={(contact) => {
          setContacts((current) => [...current.filter((item) => item._id !== contact._id), contact]
            .sort((a, b) => a.fullName.localeCompare(b.fullName)));
          setContactId(contact._id);
          setContactSearch('');
          toast.success('Contact added and selected.');
        }}
      />

      {/* Edit Task Modal */}
      {canManage && <Modal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        title={`Edit ${selectedTask?.taskKey || 'Task'}`}
      >
        <form onSubmit={handleEditSubmit} className="form-stack">
          {formError && <div className="form-error-banner">{formError}</div>}

          <FormField label="Task Title" required>
            <input
              type="text"
              className="input-field"
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              required
            />
          </FormField>

          <FormField label="Description">
            <textarea
              className="input-field textarea"
              rows={3}
              value={formDesc}
              onChange={(e) => setFormDesc(e.target.value)}
            />
          </FormField>

          <FormField label="Assign To" required as="div">
            <input
              type="search"
              className="input-field"
              placeholder="Search contacts by name or number"
              value={contactSearch}
              onChange={(e) => setContactSearch(e.target.value)}
              aria-label="Search contacts"
            />
            <select
              className="input-field"
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
              required
            >
              <option value="">Select a contact</option>
              {contacts.filter((contact) =>
                (contact.isActive || contact._id === contactId) &&
                `${contact.fullName} ${contact.whatsappNumber}`.toLowerCase().includes(contactSearch.toLowerCase())
              ).map((contact) => (
                <option key={contact._id} value={contact._id}>
                  {contact.fullName} · {formatWhatsAppNumber(contact.whatsappNumber)}{contact.isActive ? '' : ' (Inactive)'}
                </option>
              ))}
            </select>
            <Button type="button" variant="secondary" size="sm" onClick={() => setIsQuickContactOpen(true)}>
              + Add New Contact
            </Button>
          </FormField>

          <div className="form-grid-2">
            <FormField label="Status">
              <select
                className="input-field"
                value={formStatus}
                onChange={(e) => setFormStatus(e.target.value)}
              >
                <StatusOptions current={formStatus} />
              </select>
            </FormField>

            <FormField label="Priority">
              <select
                className="input-field"
                value={formPriority}
                onChange={(e) => setFormPriority(e.target.value)}
              >
                <option value="Low">Low</option>
                <option value="Medium">Medium</option>
                <option value="High">High</option>
                <option value="Urgent">Urgent</option>
              </select>
            </FormField>
          </div>

          <div className="form-grid-2">
            <FormField label="Start Date">
              <input
                type="date"
                className="input-field"
                value={formStartDate}
                onChange={(e) => setFormStartDate(e.target.value)}
              />
            </FormField>

            <FormField label="Due Date">
              <input
                type="date"
                className="input-field"
                value={formDueDate}
                onChange={(e) => setFormDueDate(e.target.value)}
              />
            </FormField>
          </div>

          <div className="modal-actions-footer">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsEditModalOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" isLoading={submitting}>
              Save Changes
            </Button>
          </div>
        </form>
      </Modal>}
    </PageContainer>
  );
};

// Row component for Table view
const TaskRow = ({ task, visibleCols, onOpenDetails, onOpenEdit, canManage, onDeleteTask }) => {
  const overdue = isTaskOverdue(task.dueDate) && task.status !== 'Done';
  const hours = task.totalTimeSpentMinutes ? (task.totalTimeSpentMinutes / 60).toFixed(1) : '0';

  return (
    <tr onClick={() => onOpenDetails(task)} className="cursor-pointer hover:bg-slate-50">
      {visibleCols.key && (
        <td className="font-semibold text-sky-600">
          <span className="task-key-tag">{task.taskKey}</span>
        </td>
      )}
      {visibleCols.title && (
        <td className="font-medium">
          <span title={task.title}>{task.title}</span>
        </td>
      )}
      {visibleCols.project && (
        <td>{task.project?.name || '—'}</td>
      )}
      {visibleCols.assignees && (
        <td>{task.assignedContact?.fullName || 'Unassigned'}</td>
      )}
      {visibleCols.status && (
        <td><StatusBadge status={task.status} size="sm" /></td>
      )}
      {visibleCols.priority && (
        <td><StatusBadge status={task.priority} size="sm" /></td>
      )}
      {visibleCols.dueDate && (
        <td className={overdue ? 'text-rose-600 font-semibold' : ''}>
          {task.dueDate ? formatDate(task.dueDate) : '—'}
        </td>
      )}
      {visibleCols.timeSpent && (
        <td>
          <span className="text-slate-600 font-medium">{hours} hrs</span>
        </td>
      )}
      {visibleCols.actions && (
        <td className="text-right" onClick={(e) => e.stopPropagation()}>
          <div className="table-actions-btns">
            <button
              className="action-icon-btn"
              title="Inspect task details"
              onClick={() => onOpenDetails(task)}
            >
              <Eye size={15} />
            </button>
            {canManage && <button
              className="action-icon-btn"
              title="Edit task"
              onClick={() => onOpenEdit(task)}
            >
              <Edit2 size={15} />
            </button>}
            {canManage && (
              <button
                className="action-icon-btn"
                title="Delete task"
                style={{ color: '#ef4444' }}
                onClick={() => onDeleteTask?.(task._id, task.title)}
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
        </td>
      )}
    </tr>
  );
};

export default AllTasksPage;

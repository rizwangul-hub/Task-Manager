import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { LayoutDashboard, Lock, Plus, Settings2, Trash2 } from 'lucide-react';
import DashboardForm from '../components/dashboard/DashboardForm';
import DashboardWidget from '../components/dashboard/DashboardWidget';
import ItemsModal from '../components/dashboard/ItemsModal';
import WidgetForm from '../components/dashboard/WidgetForm';
import PageContainer from '../components/layout/PageContainer';
import TaskDetailsModal from '../components/tasks/TaskDetailsModal';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import ErrorState from '../components/ui/ErrorState';
import LoadingState from '../components/ui/LoadingState';
import { useToast } from '../hooks/useToast';
import { boardService } from '../services/boardService';
import { dashboardService } from '../services/dashboardService';
import { projectService } from '../services/projectService';
import { socketService } from '../services/socket';

const MAIN = 'main';
const REFRESH_DELAY = 2000;
const addressOf = (id) => (id === MAIN ? '/' : `/dashboards/${id}`);

/** Widgets with numbers and charts from one, several or all boards. */
const DashboardPage = () => {
  const { id = MAIN } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [dashboards, setDashboards] = useState([]);
  const [error, setError] = useState('');
  const [data, setData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [filters, setFilters] = useState({});
  const [version, setVersion] = useState(0);
  const [boards, setBoards] = useState([]);
  const [columns, setColumns] = useState([]);
  const [panel, setPanel] = useState(null); // { type: 'dashboard' | 'new' | 'widget', widget }
  const [selection, setSelection] = useState(null);
  const [openTaskId, setOpenTaskId] = useState(null);
  const [draggedId, setDraggedId] = useState(null);
  const request = useRef(0);
  const saving = useRef(Promise.resolve());

  const dashboard = dashboards.find((entry) => entry._id === id);
  const refresh = useCallback(() => setVersion((current) => current + 1), []);

  const loadDashboards = useCallback(async () => {
    setError('');
    try {
      const response = await dashboardService.getDashboards();
      setDashboards(response.data.dashboards);
    } catch (loadError) {
      setError(loadError.message || 'Could not load the dashboards.');
      setIsLoading(false);
    }
  }, []);
  useEffect(() => { loadDashboards(); }, [loadDashboards]);

  useEffect(() => {
    projectService.getProjects({ limit: 100 }).then((response) => setBoards(response.data.projects || [])).catch(() => {});
    boardService.getColumns().then((response) => setColumns((response.data.columns || []).filter(({ type }) => type === 'Number'))).catch(() => {});
  }, []);

  // Another dashboard starts without the numbers and filters of the last one
  useEffect(() => { setData(null); setFilters({}); setSelection(null); }, [id]);

  const hasDashboards = dashboards.length > 0;
  const isKnown = Boolean(dashboard);
  useEffect(() => {
    if (!isKnown) return;
    const current = request.current + 1;
    request.current = current;
    setIsLoading(true);
    dashboardService.getData(id, filters)
      .then((response) => { if (request.current === current) { setData(response.data); setError(''); } })
      .catch((loadError) => { if (request.current === current) setError(loadError.message || 'Could not load the numbers.'); })
      .finally(() => { if (request.current === current) setIsLoading(false); });
  }, [isKnown, id, filters, version]);

  useEffect(() => {
    const socket = socketService.connect();
    if (!socket) return undefined;
    let timer;
    const later = () => { clearTimeout(timer); timer = setTimeout(refresh, REFRESH_DELAY); };
    const events = ['task:created', 'task:new', 'task:updated'];
    events.forEach((event) => socket.on(event, later));
    return () => {
      clearTimeout(timer);
      events.forEach((event) => socket.off(event, later));
    };
  }, [refresh]);

  const numberColumns = useMemo(() => columns.map((column) => ({
    ...column, boardName: boards.find((board) => board._id === (column.project?._id || column.project))?.name || ''
  })), [columns, boards]);

  const replace = (next) => setDashboards((current) => current.map((entry) => (entry._id === next._id ? next : entry)));

  /** Shows the change at once and saves it; changes are saved one after another. */
  const save = async (changes) => {
    const before = dashboard;
    replace({ ...dashboard, ...changes });
    const attempt = saving.current.then(() => dashboardService.updateDashboard(before._id, changes));
    saving.current = attempt.catch(() => {});
    try {
      await attempt;
      refresh();
      return true;
    } catch (saveError) {
      toast.error(saveError.message || 'Could not save the dashboard.');
      loadDashboards();
      return false;
    }
  };
  const widgets = dashboard?.widgets || [];
  const saveWidgets = (next) => save({ widgets: next });

  const saveWidget = async (widget) => {
    const isNew = !widgets.some((entry) => entry.id === widget.id);
    const isSaved = await saveWidgets(isNew ? [...widgets, widget] : widgets.map((entry) => (entry.id === widget.id ? widget : entry)));
    if (isSaved) setPanel(null);
    return isSaved;
  };
  const moveWidget = (from, to) => {
    if (from < 0 || to < 0 || from === to) return;
    const next = [...widgets];
    next.splice(to, 0, ...next.splice(from, 1));
    saveWidgets(next);
  };
  const copyWidget = (index) => {
    const widget = widgets[index];
    const next = [...widgets];
    next.splice(index + 1, 0, { ...widget, id: `w${Date.now().toString(36)}`, title: `${widget.title} (copy)`.slice(0, 60) });
    saveWidgets(next);
  };
  const createDashboard = async (values) => {
    try {
      const response = await dashboardService.createDashboard(values);
      setDashboards((current) => [...current, response.data.dashboard]);
      setPanel(null);
      navigate(addressOf(response.data.dashboard._id));
      return true;
    } catch (createError) {
      toast.error(createError.message || 'Could not make the dashboard.');
      return false;
    }
  };
  const deleteDashboard = async () => {
    if (!window.confirm(`Delete the dashboard "${dashboard.name}"? The boards and items stay as they are.`)) return;
    try {
      await dashboardService.deleteDashboard(dashboard._id);
      setDashboards((current) => current.filter((entry) => entry._id !== dashboard._id));
      navigate('/');
    } catch (deleteError) {
      toast.error(deleteError.message || 'Could not delete the dashboard.');
    }
  };
  const setFilter = (name) => (event) => {
    const { [name]: _old, ...rest } = filters;
    setFilters(event.target.value ? { ...rest, [name]: event.target.value } : rest);
  };

  const canChange = Boolean(dashboard?.canChange);
  return (
    <PageContainer
      className="board-page dashboards-page"
      title={dashboard?.name || 'Dashboard'}
      actions={canChange && (
        <>
          <Button icon={Plus} onClick={() => setPanel({ type: 'widget' })}>Add widget</Button>
          <Button variant="secondary" icon={Settings2} onClick={() => setPanel({ type: 'dashboard' })}>Settings</Button>
          {!dashboard.isMain && <Button variant="secondary" icon={Trash2} aria-label="Delete this dashboard" title="Delete this dashboard" onClick={deleteDashboard} />}
        </>
      )}
    >
      <div className="board-tabs" role="group" aria-label="Dashboards">
        {dashboards.map((entry) => (
          <button type="button" key={entry._id} className={entry._id === id ? 'active' : ''} aria-pressed={entry._id === id} onClick={() => navigate(addressOf(entry._id))}>
            <LayoutDashboard size={15} /> {entry.name} {!entry.isShared && <Lock size={12} aria-label="Only you see this dashboard" />}
          </button>
        ))}
        <button type="button" onClick={() => setPanel({ type: 'new' })}><Plus size={15} /> New dashboard</button>
      </div>

      {hasDashboards && !dashboard && <EmptyState icon={LayoutDashboard} title="This dashboard does not exist any more" description="Choose another one above." />}
      {error && <ErrorState title="Could not load the dashboard" message={error} onRetry={hasDashboards ? refresh : loadDashboards} />}
      {!error && !hasDashboards && <LoadingState message="Loading dashboard..." />}

      {dashboard && !error && (
        <>
          <div className="dashboard-filters">
            <select className="filter-select" aria-label="Board" value={filters.board || ''} onChange={setFilter('board')}>
              <option value="">{dashboard.boards.length ? 'All its boards' : 'All boards'}</option>
              {(data?.boards || []).length === 0 && filters.board && <option value={filters.board}>Chosen board</option>}
              {(data?.boards || []).map((board) => <option key={board._id} value={board._id}>{board.name}</option>)}
            </select>
            <select className="filter-select" aria-label="Person" value={filters.person || ''} onChange={setFilter('person')}>
              <option value="">Everyone</option>
              {filters.person && !data?.people.some(({ key }) => key === filters.person) && <option value={filters.person}>Chosen person</option>}
              {(data?.people || []).map((person) => <option key={person.key} value={person.key}>{person.label}</option>)}
            </select>
            {(filters.board || filters.person) && <button type="button" className="alert-link" onClick={() => setFilters({})}>Clear</button>}
            <span className="widget-note">Subitems are not counted.</span>
          </div>
          {data?.isPartial && <p className="text-danger">There are more than 20,000 items; only the newest are counted.</p>}
          {!widgets.length && <EmptyState icon={LayoutDashboard} title="No widgets yet" description={canChange ? 'Choose "Add widget" to show numbers and charts here.' : 'Its maker has not added anything yet.'} />}
          <div className={`widget-grid ${isLoading && data ? 'is-loading' : ''}`} aria-busy={isLoading}>
            {widgets.map((widget, index) => (
              <DashboardWidget
                key={widget.id}
                widget={widget}
                result={data?.results[widget.id]}
                columns={numberColumns}
                canChange={canChange}
                isFirst={index === 0}
                isLast={index === widgets.length - 1}
                onChange={(changes) => saveWidgets(widgets.map((entry) => (entry.id === widget.id ? { ...entry, ...changes } : entry)))}
                onEdit={() => setPanel({ type: 'widget', widget })}
                onCopy={() => copyWidget(index)}
                onDelete={() => { if (window.confirm(`Remove "${widget.title}" from this dashboard? The items stay as they are.`)) saveWidgets(widgets.filter((entry) => entry.id !== widget.id)); }}
                onMove={(step) => moveWidget(index, index + step)}
                onOpenItems={setSelection}
                onOpenTask={setOpenTaskId}
                dragProps={{
                  onDragStart: (event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', widget.title); setDraggedId(widget.id); },
                  onDragOver: (event) => { if (draggedId) event.preventDefault(); },
                  onDrop: (event) => { if (!draggedId) return; event.preventDefault(); moveWidget(widgets.findIndex((entry) => entry.id === draggedId), index); setDraggedId(null); },
                  onDragEnd: () => setDraggedId(null),
                  'data-dragged': draggedId === widget.id || undefined
                }}
              />
            ))}
          </div>
        </>
      )}

      {panel?.type === 'widget' && <WidgetForm widget={panel.widget} columns={numberColumns} onSave={saveWidget} onClose={() => setPanel(null)} />}
      {panel?.type === 'new' && <DashboardForm boards={boards} onSave={createDashboard} onClose={() => setPanel(null)} />}
      {panel?.type === 'dashboard' && (
        <DashboardForm
          dashboard={dashboard} boards={boards} onClose={() => setPanel(null)}
          onSave={async (values) => { const isSaved = await save(values); if (isSaved) { setFilters({}); setPanel(null); } return isSaved; }}
        />
      )}
      {selection && dashboard && <ItemsModal dashboardId={id} selection={selection} filters={filters} version={version} onOpenTask={setOpenTaskId} onClose={() => setSelection(null)} />}
      <TaskDetailsModal isOpen={Boolean(openTaskId)} taskId={openTaskId} onClose={() => setOpenTaskId(null)} onTaskUpdated={refresh} onTaskDeleted={refresh} />
    </PageContainer>
  );
};

export default DashboardPage;

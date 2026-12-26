import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Users } from 'lucide-react';
import PageContainer from '../components/layout/PageContainer';
import EmptyState from '../components/ui/EmptyState';
import ErrorState from '../components/ui/ErrorState';
import LoadingState from '../components/ui/LoadingState';
import StatusBadge from '../components/ui/StatusBadge';
import TaskDetailsModal from '../components/tasks/TaskDetailsModal';
import { boardService } from '../services/boardService';
import { projectService } from '../services/projectService';
import { taskService } from '../services/taskService';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { formatDate } from '../utils/date';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKS = 5;
const LIMIT_KEY = 'pixx_workload_limit';

/** Overdue, then one column per week from Monday, then later and undated work. */
const buildColumns = () => {
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const monday = today - ((new Date(today).getUTCDay() + 6) % 7) * DAY_MS;
  const shortDate = (time) => new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const weeks = Array.from({ length: WEEKS }, (_, index) => {
    const start = monday + index * 7 * DAY_MS;
    const end = start + 7 * DAY_MS;
    return {
      key: `week-${index}`,
      label: index === 0 ? 'This week' : index === 1 ? 'Next week' : `From ${shortDate(start)}`,
      isWeek: true,
      has: (due) => due !== null && due >= Math.max(start, today) && due < end
    };
  });
  return [
    { key: 'overdue', label: 'Overdue', has: (due) => due !== null && due < today },
    ...weeks,
    { key: 'later', label: 'Later', has: (due) => due !== null && due >= monday + WEEKS * 7 * DAY_MS },
    { key: 'none', label: 'No date', has: (due) => due === null }
  ];
};
const dueTime = (task) => (task.dueDate ? Date.parse(task.dueDate.slice(0, 10)) : null);

const WorkloadPage = () => {
  const canManage = useAuth().canManageBoard();
  const { toast } = useToast();
  const [people, setPeople] = useState([]);
  const [isPartial, setIsPartial] = useState(false);
  const [projects, setProjects] = useState([]);
  const [project, setProject] = useState('');
  const [limit, setLimit] = useState(() => Number(localStorage.getItem(LIMIT_KEY)) || 5);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [openTaskId, setOpenTaskId] = useState(null);
  const columns = useMemo(buildColumns, []);

  const load = useCallback(async () => {
    setError('');
    try {
      const { data } = await boardService.getWorkload(project);
      setPeople(data.people);
      setIsPartial(data.isPartial);
    } catch (loadError) {
      setError(loadError.message || 'Could not load the workload.');
    } finally {
      setLoading(false);
    }
  }, [project]);
  useEffect(() => { if (canManage) load(); }, [canManage, load]);
  useEffect(() => {
    projectService.getProjects({ limit: 100 }).then((response) => setProjects(response.data.projects || [])).catch(() => {});
  }, []);

  if (!canManage) {
    return <PageContainer title="Workload"><EmptyState icon={Users} title="Managers only" description="Ask an admin or manager to see the team's workload." /></PageContainer>;
  }

  const contacts = people.filter((person) => person.contactId && person.detail !== 'Inactive contact');
  const chosen = selected && people.find((person) => person.id === selected.person);
  const chosenColumn = selected && columns.find((column) => column.key === selected.column);
  const chosenTasks = chosen ? chosen.tasks.filter((task) => !chosenColumn || chosenColumn.has(dueTime(task))) : [];

  const reassign = async (task, contactId) => {
    const contact = contacts.find((person) => person.contactId === contactId);
    if (!window.confirm(`Give "${task.title}" to ${contact.name}? They will be notified.`)) return;
    try {
      await taskService.updateTask(task._id, { contactId });
      toast.success(`Task given to ${contact.name}.`);
      await load();
    } catch (assignError) {
      toast.error(assignError.message || 'Could not move the task.');
    }
  };
  const loadOf = (column, count) => (!count ? '' : column.key === 'overdue' ? 'is-over' : !column.isWeek ? 'is-plain' : count > limit ? 'is-over' : count === limit ? 'is-full' : 'is-ok');

  return (
    <PageContainer title="Workload" subtitle="Open tasks for each person, by due date. Choose a number to see the tasks and move them to someone else.">
      <div className="workload-controls">
        <label>Board
          <select className="filter-select" value={project} onChange={(event) => { setProject(event.target.value); setSelected(null); }}>
            <option value="">All boards</option>
            {projects.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}
          </select>
        </label>
        <label>Tasks one person can do in a week
          <input className="filter-select" type="number" min="1" max="99" value={limit} onChange={(event) => {
            const next = Math.min(99, Math.max(1, Number(event.target.value) || 1));
            setLimit(next);
            localStorage.setItem(LIMIT_KEY, next);
          }} />
        </label>
        <span className="workload-key"><i className="is-ok" /> Has room <i className="is-full" /> Full <i className="is-over" /> Too much or overdue</span>
      </div>
      {isPartial && <p className="text-danger">There are more than 3,000 open tasks. Choose a board to see complete numbers.</p>}
      {loading && <LoadingState message="Loading workload..." />}
      {error && <ErrorState title="Could not load the workload" message={error} onRetry={load} />}
      {!loading && !error && !people.length && <EmptyState icon={Users} title="No people yet" description="Add your employees in Contacts, then assign tasks to them." />}
      {!loading && !error && people.length > 0 && (
        <div className="workload-scroll">
          <table className="workload-table">
            <thead><tr><th scope="col">Person</th>{columns.map((column) => <th scope="col" key={column.key}>{column.label}</th>)}<th scope="col">All open</th></tr></thead>
            <tbody>
              {people.map((person) => (
                <tr key={person.id}>
                  <th scope="row">{person.name}{person.detail && <small>{person.detail}</small>}</th>
                  {columns.map((column) => {
                    const count = person.tasks.filter((task) => column.has(dueTime(task))).length;
                    const isOpen = selected?.person === person.id && selected.column === column.key;
                    return (
                      <td key={column.key}>
                        {count > 0 && <button type="button" className={`workload-cell ${loadOf(column, count)}`} aria-pressed={isOpen} aria-label={`${person.name}, ${column.label}: ${count} ${count === 1 ? 'task' : 'tasks'}`} onClick={() => setSelected(isOpen ? null : { person: person.id, column: column.key })}>{count}</button>}
                      </td>
                    );
                  })}
                  <td>{person.tasks.length
                    ? <button type="button" className="workload-cell is-plain" aria-label={`${person.name}, all open: ${person.tasks.length}`} onClick={() => setSelected({ person: person.id, column: null })}>{person.tasks.length}</button>
                    : <span className="workload-free">Free</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {chosen && (
        <section className="workload-tasks">
          <h2>{chosen.name}: {chosenColumn?.label || 'All open'}</h2>
          {!chosenTasks.length && <p className="automation-hint">No tasks here now.</p>}
          {chosenTasks.map((task) => (
            <div className="workload-task" key={task._id}>
              <button type="button" className="workload-title" onClick={() => setOpenTaskId(task._id)}>{task.title}</button>
              <StatusBadge status={task.status} size="sm" />
              <span>{task.priority}</span>
              <span>{task.dueDate ? formatDate(task.dueDate) : 'No date'}</span>
              <select className="board-label-select" aria-label={`Give ${task.title} to`} value="" onChange={(event) => reassign(task, event.target.value)}>
                <option value="" disabled>Give to...</option>
                {contacts.filter((person) => person.id !== chosen.id).map((person) => <option key={person.id} value={person.contactId}>{person.name}</option>)}
              </select>
            </div>
          ))}
        </section>
      )}
      <TaskDetailsModal isOpen={Boolean(openTaskId)} taskId={openTaskId} onClose={() => setOpenTaskId(null)} onTaskUpdated={load} onTaskDeleted={load} />
    </PageContainer>
  );
};

export default WorkloadPage;

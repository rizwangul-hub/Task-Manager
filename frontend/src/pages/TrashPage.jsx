import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RotateCcw, Search, Trash2 } from 'lucide-react';
import PageContainer from '../components/layout/PageContainer';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import ErrorState from '../components/ui/ErrorState';
import LoadingState from '../components/ui/LoadingState';
import { taskService } from '../services/taskService';
import { useToast } from '../hooks/useToast';
import { formatDateTime } from '../utils/date';

export const TrashPage = () => {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await taskService.getTrash({ page, search: search.trim() });
      setData(res.data);
      setError('');
    } catch (err) {
      setError(err.message || 'Could not load the trash.');
    }
  }, [page, search]);

  useEffect(() => {
    const timer = setTimeout(load, 250);
    return () => clearTimeout(timer);
  }, [load]);

  const restore = async (task) => {
    setBusyId(task._id);
    try {
      await taskService.archiveTask(task._id, false);
      toast.success(`"${task.title}" is back${task.project ? ` on ${task.project.name}` : ''}.`);
      if (data.tasks.length === 1 && page > 1) setPage(page - 1);
      else await load();
    } catch (err) {
      toast.error(err.message || 'Could not restore the task.');
    }
    setBusyId(null);
  };

  const pages = data?.pagination.pages || 1;

  return (
    <PageContainer title="Trash" subtitle="Deleted tasks stay here with their updates and files. Restore one to put it back on its board.">
      <label className="trash-search">
        <Search size={16} />
        <input type="search" aria-label="Search the trash" placeholder="Search deleted tasks" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
      </label>
      {error ? <ErrorState message={error} onRetry={load} /> : !data ? <LoadingState message="Loading the trash..." /> : data.tasks.length === 0 ? (
        <EmptyState icon={Trash2} title={search.trim() ? 'Nothing found' : 'The trash is empty'} description={search.trim() ? 'No deleted task matches your search.' : 'Tasks you delete will appear here.'} />
      ) : (
        <ul className="trash-list">
          {data.tasks.map((task) => (
            <li key={task._id}>
              <div>
                <strong>{task.title}</strong>
                <span>
                  {[task.taskKey, task.project ? `${task.project.name}${task.project.isArchived ? ' (archived board)' : ''}` : 'No board', task.parentTask ? `Subitem of ${task.parentTask.title}` : task.groupTitle].filter(Boolean).join(' · ')}
                </span>
              </div>
              <span>Deleted {task.archivedAt ? formatDateTime(task.archivedAt) : 'earlier'}{task.archivedBy ? ` by ${task.archivedBy.name}` : ''}</span>
              <Button size="sm" variant="secondary" isLoading={busyId === task._id} disabled={Boolean(busyId)} onClick={() => restore(task)}><RotateCcw size={14} /> Restore</Button>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="trash-pages">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page} of {pages}</span>
          <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
      <p className="trash-hint">Looking for a whole board? Open <Link to="/projects">Projects</Link> and tick &quot;Show Archived&quot;.</p>
    </PageContainer>
  );
};

export default TrashPage;

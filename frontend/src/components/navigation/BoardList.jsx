import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { PanelLeft, Plus } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useToast } from '../../hooks/useToast';
import { projectService } from '../../services/projectService';

/** Boards need a short key for their task numbers; take it from the name. */
const boardKey = (name) => {
  const letters = name.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  return `${letters || 'BRD'}${Math.floor(100 + Math.random() * 900)}`;
};

const BoardList = ({ onNavigate }) => {
  const { canManageBoard } = useAuth();
  const { toast } = useToast();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [boards, setBoards] = useState([]);
  const [name, setName] = useState(null);
  const [saving, setSaving] = useState(false);
  const current = location.pathname === '/all-tasks' ? searchParams.get('board') || '' : null;

  const listRef = useRef(null);
  // The list scrolls by itself, so bring the open board into view
  useEffect(() => { listRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' }); }, [current, boards.length]);

  const load = useCallback(() => projectService.getProjects({ limit: 100 })
    .then((res) => setBoards(res.data.projects || []))
    .catch(() => {}), []);
  // Boards can also be added or renamed on the Projects page
  useEffect(() => { load(); }, [load, location.pathname]);

  const create = async (event) => {
    event.preventDefault();
    const title = name.trim();
    if (!title || saving) return;
    setSaving(true);
    try {
      await projectService.createProject({ name: title, projectKey: boardKey(title) });
      projectService.invalidateCache();
      await load();
      setName(null);
    } catch (err) {
      toast.error(err.message || 'Could not create the board.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="board-list" aria-label="Boards">
      <header>
        <span>Boards</span>
        {canManageBoard() && (
          <button type="button" aria-label="New board" title="New board" onClick={() => setName((value) => (value === null ? '' : null))}>
            <Plus size={17} />
          </button>
        )}
      </header>
      {name !== null && (
        <form onSubmit={create}>
          <input
            autoFocus
            aria-label="Board name"
            placeholder="Board name, then Enter"
            maxLength={150}
            value={name}
            disabled={saving}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape') setName(null); }}
          />
        </form>
      )}
      <ul ref={listRef}>
        {[{ _id: '', name: 'All boards' }, ...boards].map((board) => (
          <li key={board._id || 'all'}>
            <Link
              to={board._id ? `/all-tasks?board=${board._id}` : '/all-tasks'}
              className={current === board._id ? 'active' : ''}
              aria-current={current === board._id ? 'page' : undefined}
              title={board.name}
              onClick={onNavigate}
            >
              <PanelLeft size={16} /> <span>{board.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
};

export default BoardList;

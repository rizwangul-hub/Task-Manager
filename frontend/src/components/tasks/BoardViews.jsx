import React, { useEffect, useRef, useState } from 'react';
import { Calendar, Globe, LayoutGrid, List, Lock, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';

const ICONS = { table: List, kanban: LayoutGrid, timeline: Calendar };

/** Saved views as extra tabs, with a menu on the open one. */
const BoardViews = ({ views, activeId, isChanged, canShare, userId, onOpen, onCreate, onUpdate, onDelete, onSaveChanges }) => {
  const [panel, setPanel] = useState(null); // 'new' | 'menu'
  const [name, setName] = useState('');
  const [isShared, setIsShared] = useState(false);
  const [saving, setSaving] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!panel) return undefined;
    const close = (event) => { if (event.key === 'Escape' || (event.type === 'mousedown' && !ref.current?.contains(event.target))) setPanel(null); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [panel]);

  const create = async (event) => {
    event.preventDefault();
    setSaving(true);
    if (await onCreate(name.trim(), canShare && isShared)) {
      setPanel(null);
      setName('');
      setIsShared(false);
    }
    setSaving(false);
  };
  const run = (action) => () => { setPanel(null); action(); };

  return (
    <>
      {views.map((view) => {
        const Icon = ICONS[view.settings.viewMode] || List;
        const isActive = view._id === activeId;
        const canEdit = view.createdBy === userId || canShare;
        return (
          <span className="board-view-tab" key={view._id} ref={isActive && panel === 'menu' ? ref : undefined}>
            <button type="button" className={isActive ? 'active' : ''} aria-pressed={isActive} onClick={() => onOpen(view)}>
              <Icon size={15} /> {view.name} {!view.isShared && <Lock size={12} aria-label="Only you see this view" />}
            </button>
            {isActive && canEdit && (
              <button type="button" className="board-view-more" aria-label={`Options for view ${view.name}`} aria-expanded={panel === 'menu'} onClick={() => setPanel(panel === 'menu' ? null : 'menu')}><MoreHorizontal size={16} /></button>
            )}
            {isActive && panel === 'menu' && (
              <div className="group-menu-panel">
                <button type="button" onClick={run(() => {
                  const next = window.prompt('New name for this view', view.name)?.trim().slice(0, 40);
                  if (next && next !== view.name) onUpdate(view, { name: next });
                })}><Pencil size={15} /> Rename</button>
                {canShare && (
                  <button type="button" onClick={run(() => onUpdate(view, { isShared: !view.isShared }))}>
                    {view.isShared ? <><Lock size={15} /> Only for {view.createdBy === userId ? 'me' : 'its maker'}</> : <><Globe size={15} /> Show to everyone</>}
                  </button>
                )}
                <button type="button" onClick={run(() => { if (window.confirm(`Delete the view "${view.name}"? The tasks stay as they are.`)) onDelete(view); })}><Trash2 size={15} /> Delete view</button>
              </div>
            )}
            {isActive && canEdit && isChanged && <button type="button" className="board-view-save" onClick={onSaveChanges}>Save changes</button>}
          </span>
        );
      })}
      <span className="board-view-tab" ref={panel === 'new' ? ref : undefined}>
        <button type="button" aria-expanded={panel === 'new'} title="Save the filters, sorting and columns you see now" onClick={() => setPanel(panel === 'new' ? null : 'new')}><Plus size={15} /> Save view</button>
        {panel === 'new' && (
          <form className="group-menu-panel board-view-form" onSubmit={create}>
            <strong>Save this view</strong>
            <p>Keeps the filters, sorting, grouping and columns you see now.</p>
            <input autoFocus aria-label="View name" placeholder="Such as: Late tasks" maxLength={40} value={name} onChange={(event) => setName(event.target.value)} />
            {canShare && <label><input type="checkbox" checked={isShared} onChange={(event) => setIsShared(event.target.checked)} /> Everyone can see it</label>}
            <button type="submit" className="board-view-submit" disabled={saving || !name.trim()}>Save view</button>
          </form>
        )}
      </span>
    </>
  );
};

export default BoardViews;

import React, { useState } from 'react';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import { GROUPINGS, SIZES, TASK_SETS, TREND_WEEKS, WIDGET_KINDS, describeWidget } from '../../utils/dashboards';

const newWidget = (kind) => ({
  id: `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
  type: kind.type,
  size: kind.size,
  title: '',
  ...(['number', 'chart', 'items'].includes(kind.type) ? { show: kind.type === 'items' ? 'overdue' : 'open' } : {}),
  ...(kind.type === 'chart' ? { by: 'status' } : {}),
  ...(kind.type === 'trend' ? { weeks: 12 } : {})
});

/** First what kind of widget, then its settings. `widget` is given when one is changed. */
const WidgetForm = ({ widget, columns, onSave, onClose }) => {
  const [draft, setDraft] = useState(widget || null);
  const [saving, setSaving] = useState(false);
  const set = (changes) => setDraft((current) => ({ ...current, ...changes }));
  const kind = draft && WIDGET_KINDS.find(({ type }) => type === draft.type);
  const suggested = draft && (describeWidget(draft, columns) || (draft.type === 'items' ? TASK_SETS.find(([key]) => key === draft.show)[1] : { battery: 'Status of all work', workload: 'Open items per person', trend: 'Added and finished per week' }[draft.type]));

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    if (!await onSave({ ...draft, title: (draft.title.trim() || suggested).slice(0, 60) })) setSaving(false);
  };

  return (
    <Modal isOpen onClose={onClose} title={widget ? 'Widget settings' : draft ? `New ${kind.label.toLowerCase()} widget` : 'Add a widget'} maxWidth="520px">
      {!draft ? (
        <div className="widget-kinds">
          {WIDGET_KINDS.map((option) => (
            <button type="button" key={option.type} onClick={() => setDraft(newWidget(option))}><strong>{option.label}</strong><span>{option.hint}</span></button>
          ))}
        </div>
      ) : (
        <form className="widget-form" onSubmit={save}>
          {draft.show && (
            <label>Which items
              <select className="input-field" value={draft.show} onChange={(event) => set({ show: event.target.value })}>{TASK_SETS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
            </label>
          )}
          {draft.by && (
            <label>One bar for each
              <select className="input-field" value={draft.by} onChange={(event) => set({ by: event.target.value })}>{GROUPINGS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
            </label>
          )}
          {['number', 'chart'].includes(draft.type) && columns.length > 0 && (
            <label>What to show
              <select className="input-field" value={draft.column || ''} onChange={(event) => set({ column: event.target.value })}>
                <option value="">How many items</option>
                {columns.map((column) => <option key={column.key} value={column.key}>Total of {column.label}{column.boardName ? ` (${column.boardName})` : ''}</option>)}
              </select>
            </label>
          )}
          {draft.weeks && (
            <label>How far back
              <select className="input-field" value={draft.weeks} onChange={(event) => set({ weeks: Number(event.target.value) })}>{TREND_WEEKS.map((weeks) => <option key={weeks} value={weeks}>{weeks} weeks</option>)}</select>
            </label>
          )}
          <label>Name
            <input className="input-field" maxLength={60} placeholder={suggested} value={draft.title} onChange={(event) => set({ title: event.target.value })} />
          </label>
          <label>Size
            <select className="input-field" value={draft.size} onChange={(event) => set({ size: event.target.value })}>{SIZES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
          </label>
          <footer>
            {!widget && <Button variant="secondary" onClick={() => setDraft(null)}>Back</Button>}
            <Button type="submit" isLoading={saving}>{widget ? 'Save' : 'Add widget'}</Button>
          </footer>
        </form>
      )}
    </Modal>
  );
};

export default WidgetForm;

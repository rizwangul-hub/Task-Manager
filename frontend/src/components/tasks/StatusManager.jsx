import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react';
import Button from '../ui/Button';
import Modal from '../ui/Modal';
import { boardService } from '../../services/boardService';
import { useToast } from '../../hooks/useToast';
import { LABEL_COLORS } from '../../utils/taskOptions';
import { setStatuses, useStatuses } from '../../utils/statusStore';

const CATEGORIES = [['todo', 'Not started'], ['active', 'In progress'], ['stuck', 'Stuck']];
const REQUIRED = ['To Do', 'Done'];

const StatusManager = ({ onClose }) => {
  const { toast } = useToast();
  const [rows, setRows] = useState(useStatuses());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const change = (index, changes) => setRows(rows.map((row, position) => (position === index ? { ...row, ...changes } : row)));
  const move = (index, by) => {
    const next = [...rows];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setRows(next);
  };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const response = await boardService.saveStatuses(rows.map(({ key, label, color, category, isHidden }) => ({ key, label, color, category, isHidden })));
      setStatuses(response.data.statuses);
      toast.success('Statuses saved.');
      onClose();
    } catch (saveError) {
      setError(saveError.message || 'Could not save the statuses.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Edit statuses" maxWidth="680px">
      <form onSubmit={save}>
        <p className="automation-hint">Renaming a status changes it on every task. Only &quot;{rows.find((row) => row.key === 'Done')?.label || 'Done'}&quot; counts as finished in reports and reminders.</p>
        {error && <div className="form-error-banner" role="alert">{error}</div>}
        {rows.map((row, index) => (
          <div className={`status-row ${row.isHidden ? 'is-off' : ''}`} key={row.key || row.id}>
            <span className={`status-swatch status-color-${row.color}`} />
            <input className="input-field" aria-label={`Name of status ${index + 1}`} required maxLength={40} value={row.label} onChange={(event) => change(index, { label: event.target.value })} />
            <select className="input-field" aria-label={`Colour of ${row.label}`} value={row.color} onChange={(event) => change(index, { color: event.target.value })}>
              {LABEL_COLORS.map((color) => <option key={color}>{color}</option>)}
            </select>
            {row.isBuiltIn
              ? <span className="status-kind">{CATEGORIES.find(([value]) => value === row.category)?.[1] || 'Finished'}</span>
              : (
                <select className="input-field" aria-label={`Type of ${row.label}`} value={row.category} onChange={(event) => change(index, { category: event.target.value })}>
                  {CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              )}
            <label className="status-show">
              <input type="checkbox" checked={!row.isHidden} disabled={REQUIRED.includes(row.key)} onChange={(event) => change(index, { isHidden: !event.target.checked })} /> Show
            </label>
            <button type="button" className="board-icon-button" aria-label={`Move ${row.label} up`} disabled={index === 0} onClick={() => move(index, -1)}><ChevronUp size={15} /></button>
            <button type="button" className="board-icon-button" aria-label={`Move ${row.label} down`} disabled={index === rows.length - 1} onClick={() => move(index, 1)}><ChevronDown size={15} /></button>
            <button type="button" className="board-icon-button" aria-label={`Delete ${row.label}`} title={row.isBuiltIn ? 'Built-in statuses can be hidden, not deleted' : undefined} disabled={row.isBuiltIn} onClick={() => setRows(rows.filter((_, position) => position !== index))}><Trash2 size={15} /></button>
          </div>
        ))}
        <div className="automation-form-actions">
          <Button variant="secondary" icon={Plus} onClick={() => setRows([...rows, { id: crypto.randomUUID(), label: '', color: 'sky', category: 'active', isHidden: false }])}>Add status</Button>
          <Button type="submit" isLoading={saving}>Save statuses</Button>
        </div>
      </form>
    </Modal>
  );
};

export default StatusManager;

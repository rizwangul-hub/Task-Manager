import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { COLUMN_TYPES, LABEL_COLORS } from '../../utils/taskOptions';

const BoardColumnManager = ({ columns, selectedProject, onCreate, onDelete }) => {
  const [label, setLabel] = useState('');
  const [type, setType] = useState('Text');
  const [options, setOptions] = useState('');
  const [thisBoardOnly, setThisBoardOnly] = useState(false);
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    const created = await onCreate({
      label: label.trim(),
      type,
      project: thisBoardOnly && selectedProject ? selectedProject._id : null,
      options: type === 'Dropdown'
        ? options.split(',').map((item) => item.trim()).filter(Boolean)
          .map((item, index) => ({ label: item, color: LABEL_COLORS[index % LABEL_COLORS.length] }))
        : []
    });
    setSaving(false);
    if (created) {
      setLabel('');
      setOptions('');
    }
  };

  return (
    <>
      {columns.map((column) => (
        <div className="board-column-row" key={column._id}>
          <span>{column.label} <small>{column.type}</small></span>
          <button type="button" className="board-icon-button" aria-label={`Delete column ${column.label}`} onClick={() => onDelete(column)}><Trash2 size={13} /></button>
        </div>
      ))}
      <form className="board-add-column-form" onSubmit={submit}>
        <input aria-label="Custom column name" placeholder="New column name" maxLength={60} value={label} onChange={(event) => setLabel(event.target.value)} />
        <select aria-label="Custom column type" value={type} onChange={(event) => setType(event.target.value)}>
          {COLUMN_TYPES.map((item) => <option key={item}>{item}</option>)}
        </select>
        <button type="submit" disabled={saving || !label.trim() || (type === 'Dropdown' && !options.trim())}><Plus size={14} /> Add</button>
        {type === 'Dropdown' && (
          <input className="is-wide" aria-label="Dropdown labels" placeholder="Labels, separated by commas" value={options} onChange={(event) => setOptions(event.target.value)} />
        )}
        {selectedProject && (
          <label className="is-wide">
            <input type="checkbox" checked={thisBoardOnly} onChange={(event) => setThisBoardOnly(event.target.checked)} /> Only on {selectedProject.name}
          </label>
        )}
      </form>
    </>
  );
};

export default BoardColumnManager;

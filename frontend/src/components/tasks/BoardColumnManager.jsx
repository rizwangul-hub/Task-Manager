import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import ColumnAlerts from './ColumnAlerts';
import { isColumnShown } from '../../utils/boardColumns';
import { formulaNames, formulaProblem } from '../../utils/formula';
import { COLUMN_TYPES, LABEL_COLORS } from '../../utils/taskOptions';

const BoardColumnManager = ({ columns, selectedProject, visibleCols, onToggle, onCreate, onSetAlerts, onDelete }) => {
  const [label, setLabel] = useState('');
  const [type, setType] = useState('Text');
  const [options, setOptions] = useState('');
  const [formula, setFormula] = useState('');
  const problem = type === 'Formula' && formula.trim() ? formulaProblem(formula, columns) : null;
  const isIncomplete = !label.trim() || (type === 'Dropdown' && !options.trim()) || (type === 'Formula' && (!formula.trim() || Boolean(problem)));
  const [thisBoardOnly, setThisBoardOnly] = useState(false);
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    const created = await onCreate({
      label: label.trim(),
      type,
      formula: type === 'Formula' ? formula.trim() : undefined,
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
      setFormula('');
    }
  };

  return (
    <>
      {columns.map((column) => (
        <div className="board-column-row" key={column._id}>
          <label title={column.formula || undefined}>
            <input type="checkbox" checked={isColumnShown(column.key, visibleCols)} onChange={() => onToggle(column.key)} />
            {column.label} <small>{column.type}</small>
          </label>
          {column.type === 'Date' && <ColumnAlerts column={column} onSave={onSetAlerts} />}
          <button type="button" className="board-icon-button" aria-label={`Delete column ${column.label}`} onClick={() => onDelete(column)}><Trash2 size={13} /></button>
        </div>
      ))}
      <form className="board-add-column-form" onSubmit={submit}>
        <input aria-label="Custom column name" placeholder="New column name" maxLength={60} value={label} onChange={(event) => setLabel(event.target.value)} />
        <select aria-label="Custom column type" value={type} onChange={(event) => setType(event.target.value)}>
          {COLUMN_TYPES.map((item) => <option key={item}>{item}</option>)}
        </select>
        <button type="submit" disabled={saving || isIncomplete}><Plus size={14} /> Add</button>
        {type === 'Dropdown' && (
          <input className="is-wide" aria-label="Dropdown labels" placeholder="Labels, separated by commas" value={options} onChange={(event) => setOptions(event.target.value)} />
        )}
        {type === 'Formula' && (
          <div className="is-wide board-formula">
            <input aria-label="Formula" placeholder="{Price} * {Quantity}" maxLength={300} value={formula} onChange={(event) => setFormula(event.target.value)} />
            <div>{formulaNames(columns).map((name) => <button type="button" key={name} onClick={() => setFormula((current) => `${current}{${name}}`)}>{name}</button>)}</div>
            <small role="status">{problem || 'Click a name to use it, with + - * / and ( ).'}</small>
          </div>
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

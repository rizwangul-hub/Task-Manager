import React from 'react';

const BoardCustomCell = ({ task, column, disabled, onSave }) => {
  const value = task.customFields?.find((item) => item.key === column.key)?.value ?? null;
  const label = `${column.label} for ${task.title}`;

  if (column.type === 'Checkbox') {
    return <input type="checkbox" aria-label={label} checked={value === true} disabled={disabled} onChange={(event) => onSave(event.target.checked)} />;
  }
  if (column.type === 'Dropdown') {
    const color = column.options?.find((option) => option.label === value)?.color;
    return (
      <select
        className={`board-label-select ${color ? `status-color-${color}` : ''}`}
        aria-label={label}
        value={value ?? ''}
        disabled={disabled}
        onChange={(event) => onSave(event.target.value || null)}
      >
        <option value="">—</option>
        {column.options?.map((option) => <option key={option.label}>{option.label}</option>)}
      </select>
    );
  }
  return (
    <input
      key={String(value)}
      className="board-custom-field"
      type={column.type === 'Number' ? 'number' : column.type === 'Date' ? 'date' : 'text'}
      step={column.type === 'Number' ? 'any' : undefined}
      aria-label={label}
      defaultValue={value ?? ''}
      disabled={disabled}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
      onBlur={(event) => {
        const next = event.target.value === ''
          ? null
          : column.type === 'Number' ? Number(event.target.value) : event.target.value;
        if (next !== value) onSave(next);
      }}
    />
  );
};

export default BoardCustomCell;

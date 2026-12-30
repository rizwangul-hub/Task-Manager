import React from 'react';
import { formulaValue } from '../../utils/formula';
import { useStatuses } from '../../utils/statusStore';

const BoardGroupSummary = ({ tasks, columns, allColumns }) => {
  const statuses = useStatuses();
  if (!tasks.length) return null;
  const done = tasks.filter((task) => task.status === 'Done').length;
  const totals = columns.filter((column) => column.type === 'Number' || column.type === 'Formula').map((column) => {
    const values = tasks
      .map((task) => (column.type === 'Formula'
        ? formulaValue(column, task, allColumns)
        : task.customFields?.find((field) => field.key === column.key)?.value))
      .filter((value) => typeof value === 'number');
    return { key: column.key, label: column.label, count: values.length, sum: values.reduce((sum, value) => sum + value, 0) };
  }).filter((total) => total.count);

  return (
    <div className="board-group-summary">
      <div className="board-status-battery" role="img" aria-label={`${done} of ${tasks.length} tasks done`}>
        {statuses.map((option) => {
          const count = tasks.filter((task) => task.status === option.key).length;
          return count ? <span key={option.key} className={`status-color-${option.color}`} style={{ flexGrow: count }} title={`${option.label}: ${count}`} /> : null;
        })}
      </div>
      <span>{done}/{tasks.length} done</span>
      {totals.map((total) => (
        <span key={total.key}>{total.label}: <strong>{total.sum.toLocaleString(undefined, { maximumFractionDigits: 2 })}</strong></span>
      ))}
    </div>
  );
};

export default BoardGroupSummary;

import React from 'react';
import { STATUS_OPTIONS } from '../../utils/taskOptions';

const BoardGroupSummary = ({ tasks, columns }) => {
  if (!tasks.length) return null;
  const done = tasks.filter((task) => task.status === 'Done').length;
  const totals = columns.filter((column) => column.type === 'Number').map((column) => {
    const values = tasks
      .map((task) => task.customFields?.find((field) => field.key === column.key)?.value)
      .filter((value) => typeof value === 'number');
    return { key: column.key, label: column.label, count: values.length, sum: values.reduce((sum, value) => sum + value, 0) };
  }).filter((total) => total.count);

  return (
    <div className="board-group-summary">
      <div className="board-status-battery" role="img" aria-label={`${done} of ${tasks.length} tasks done`}>
        {STATUS_OPTIONS.map((option) => {
          const count = tasks.filter((task) => task.status === option.value).length;
          return count ? <span key={option.value} className={`status-color-${option.color}`} style={{ flexGrow: count }} title={`${option.label}: ${count}`} /> : null;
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

import React from 'react';
import { formulaValue } from '../../utils/formula';
import { useStatuses } from '../../utils/statusStore';

/** The row under a group: how the statuses are spread and the totals, each under its own column. */
const BoardGroupSummary = ({ tasks, columns, allColumns }) => {
  const statuses = useStatuses();
  if (!tasks.length) return null;

  const figureOf = ({ key, custom }) => {
    if (key === 'status') {
      const done = tasks.filter((task) => task.status === 'Done').length;
      return (
        <div className="board-status-battery" role="img" aria-label={`${done} of ${tasks.length} items done`} title={`${done}/${tasks.length} done`}>
          {statuses.map((option) => {
            const count = tasks.filter((task) => task.status === option.key).length;
            return count ? <span key={option.key} className={`status-color-${option.color}`} style={{ flexGrow: count }} title={`${option.label}: ${count}`} /> : null;
          })}
        </div>
      );
    }
    if (custom?.type !== 'Number' && custom?.type !== 'Formula') return null;
    const values = tasks
      .map((task) => (custom.type === 'Formula' ? formulaValue(custom, task, allColumns) : task.customFields?.find((field) => field.key === key)?.value))
      .filter((value) => typeof value === 'number');
    if (!values.length) return null;
    const sum = values.reduce((total, value) => total + value, 0);
    return <><strong>{sum.toLocaleString(undefined, { maximumFractionDigits: 2 })}</strong> <small>sum</small></>;
  };

  return (
    <tr className="board-summary-row">
      <td className="board-check-column" />
      <td className="board-task-column" />
      {columns.map((column) => <td key={column.key}>{figureOf(column)}</td>)}
      <td />
    </tr>
  );
};

export default BoardGroupSummary;

import React from 'react';
import StatusBadge from '../ui/StatusBadge';
import { formatDate, isTaskOverdue } from '../../utils/date';

/** Items as rows: name with its board, people, status and due date. */
const ItemRows = ({ items, onOpen }) => (
  <ul className="item-rows">
    {items.map((item) => (
      <li key={item._id}>
        <button type="button" onClick={() => onOpen(item._id)}>
          <span className="item-row-name">{item.title}<small>{[item.board, item.people.join(', ')].filter(Boolean).join(' · ')}</small></span>
          <StatusBadge status={item.status} size="sm" />
          <span className={isTaskOverdue(item.dueDate, item.status) ? 'item-row-date is-late' : 'item-row-date'}>{item.dueDate ? formatDate(item.dueDate) : 'No date'}</span>
        </button>
      </li>
    ))}
  </ul>
);

export default ItemRows;

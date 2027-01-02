import React from 'react';

const shortDate = (day) => {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', ...(year === new Date().getFullYear() ? {} : { year: 'numeric' })
  });
};

/** A date as "Jan 5", empty when there is none. The whole cell opens the calendar. */
const DateCell = ({ label, value, disabled, onSave }) => {
  const day = value ? String(value).slice(0, 10) : '';
  return (
    <span className="date-cell">
      <span aria-hidden="true">{day && shortDate(day)}</span>
      <input
        key={day}
        type="date"
        aria-label={label}
        defaultValue={day}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.value;
          // While a year is being typed it is 0002, 0020, ...
          if (next !== day && (next ? Number(next.slice(0, 4)) >= 1900 : !event.target.validity.badInput)) onSave(next || null);
        }}
      />
    </span>
  );
};

export default DateCell;

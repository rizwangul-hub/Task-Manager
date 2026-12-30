import React, { useState } from 'react';
import { Bell } from 'lucide-react';
import Button from '../ui/Button';

const CHOICES = [[60, '60 days before'], [30, '30 days before'], [14, '14 days before'], [7, '7 days before'], [1, '1 day before'], [0, 'On the day']];
const USUAL = [30, 7, 1];

/** Bell on a date column: how long before each date people get an alert and an email. */
const ColumnAlerts = ({ column, onSave }) => {
  const saved = column.alertDays || [];
  const [isOpen, setIsOpen] = useState(false);
  const [days, setDays] = useState([]);
  const [saving, setSaving] = useState(false);

  const toggleOpen = () => {
    setDays(saved.length ? saved : USUAL);
    setIsOpen(!isOpen);
  };

  const save = async (next) => {
    setSaving(true);
    if (await onSave(column, next)) setIsOpen(false);
    setSaving(false);
  };

  return (
    <>
      <button
        type="button"
        className={`board-icon-button column-alerts-toggle ${saved.length ? 'is-on' : ''}`}
        aria-expanded={isOpen}
        aria-label={`Alerts for ${column.label}: ${saved.length ? 'on' : 'off'}`}
        title={saved.length ? 'Alerts are on' : 'Set alerts'}
        onClick={toggleOpen}
      >
        <Bell size={14} />
      </button>
      {isOpen && (
        <div className="column-alerts" role="group" aria-label={`Alerts for ${column.label}`}>
          <p>Alert and email before each date in {column.label}. They go to the people on the task and to whoever created it.</p>
          {CHOICES.map(([value, label]) => (
            <label key={value}>
              <input
                type="checkbox"
                checked={days.includes(value)}
                onChange={() => setDays(days.includes(value) ? days.filter((day) => day !== value) : [...days, value])}
              /> {label}
            </label>
          ))}
          <div>
            <Button size="sm" isLoading={saving} disabled={saving || !days.length} onClick={() => save(days)}>Save alerts</Button>
            {saved.length > 0 && <Button size="sm" variant="secondary" disabled={saving} onClick={() => save([])}>Turn off</Button>}
          </div>
        </div>
      )}
    </>
  );
};

export default ColumnAlerts;

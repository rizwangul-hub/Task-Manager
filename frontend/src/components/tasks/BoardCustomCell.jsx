import React, { useState } from 'react';
import { Pencil, Star } from 'lucide-react';
import { useToast } from '../../hooks/useToast';
import { formulaValue } from '../../utils/formula';
import { isPhoneColumn } from '../../utils/boardColumns';
import { formatWhatsAppNumber } from '../../utils/phone';
import DateCell from './DateCell';
import PeopleCell from './PeopleCell';

const LinkCell = ({ label, value, disabled, onSave }) => {
  const [isEditing, setIsEditing] = useState(false);
  const [isWrong, setIsWrong] = useState(false);
  const { toast } = useToast();
  const save = (text) => {
    const typed = text.trim();
    let next = null;
    if (typed) {
      try {
        const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(typed) ? typed : `https://${typed}`);
        if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) throw new Error('not a web address');
        next = url.href;
      } catch {
        setIsWrong(true);
        toast.error('That is not a web address. Write it like example.com');
        return;
      }
    }
    setIsEditing(false);
    setIsWrong(false);
    if (next !== value) onSave(next);
  };
  if (isEditing || !value) {
    return (
      <input
        autoFocus={isEditing}
        className="board-custom-field"
        aria-label={label}
        aria-invalid={isWrong}
        placeholder={disabled ? '' : 'Add a link'}
        defaultValue={value ?? ''}
        disabled={disabled}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') { event.currentTarget.value = value ?? ''; event.currentTarget.blur(); }
        }}
        onBlur={(event) => save(event.target.value)}
      />
    );
  }
  // Only real web addresses become a link
  const isSafe = /^https?:\/\//i.test(value);
  return (
    <span className="link-cell">
      {isSafe ? <a href={value} target="_blank" rel="noopener noreferrer" title={value}>{value.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')}</a> : <span>{String(value)}</span>}
      {!disabled && <button type="button" aria-label={`Edit ${label}`} onClick={() => setIsEditing(true)}><Pencil size={12} /></button>}
    </span>
  );
};

/** A phone number reads like one and can be called; the pencil changes it. */
const PhoneCell = ({ label, value, disabled, onSave }) => {
  const [isEditing, setIsEditing] = useState(false);
  if (isEditing) {
    return (
      <input
        autoFocus
        className="board-custom-field"
        aria-label={label}
        defaultValue={value}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setIsEditing(false); }}
        onBlur={(event) => {
          const next = event.target.value.trim() || null;
          setIsEditing(false);
          if (next !== value) onSave(next);
        }}
      />
    );
  }
  const number = formatWhatsAppNumber(value);
  return (
    <span className="link-cell">
      <a href={`tel:+${value.replace(/\D/g, '')}`}>{number.startsWith('+') ? number : `+${number}`}</a>
      {!disabled && <button type="button" aria-label={`Edit ${label}`} onClick={() => setIsEditing(true)}><Pencil size={12} /></button>}
    </span>
  );
};

const BoardCustomCell = ({ task, column, columns, contacts, disabled, onSave }) => {
  const value = task.customFields?.find((item) => item.key === column.key)?.value ?? null;
  const label = `${column.label} for ${task.title}`;

  if (column.type === 'Formula') {
    const result = formulaValue(column, task, columns);
    return <span className="formula-cell" title={column.formula}>{result === null ? '—' : result.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>;
  }
  if (column.type === 'People') {
    return <PeopleCell label={label} value={value} contacts={contacts} disabled={disabled} onSave={onSave} />;
  }
  if (column.type === 'Date') {
    return <DateCell label={label} value={value} disabled={disabled} onSave={onSave} />;
  }
  // With its country code, as WhatsApp needs it
  if (isPhoneColumn(column) && /^\+?[1-9]\d{10,14}$/.test(value)) {
    return <PhoneCell label={label} value={value} disabled={disabled} onSave={onSave} />;
  }
  if (column.type === 'Link') {
    return <LinkCell label={label} value={value} disabled={disabled} onSave={onSave} />;
  }
  if (column.type === 'Rating') {
    return (
      <span className="rating-cell" role="group" aria-label={`${label}: ${value || 0} of 5`}>
        {[1, 2, 3, 4, 5].map((star) => (
          <button type="button" key={star} className={star <= value ? 'is-on' : ''} disabled={disabled} aria-label={star === value ? 'Clear the rating' : `${star} of 5`} onClick={() => onSave(star === value ? null : star)}>
            <Star size={16} fill="currentColor" />
          </button>
        ))}
      </span>
    );
  }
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
      type={column.type === 'Number' ? 'number' : 'text'}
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

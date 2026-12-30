import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plus, Search } from 'lucide-react';

const initials = (name = '') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

/** Several contacts in one cell. */
const PeopleCell = ({ label, value, contacts, disabled, onSave }) => {
  const [rect, setRect] = useState(null);
  const [search, setSearch] = useState('');
  const panel = useRef(null);
  const trigger = useRef(null);
  const chosen = value || [];
  const people = chosen.map((id) => contacts.find((contact) => contact._id === id)).filter(Boolean);

  useEffect(() => {
    if (!rect) return undefined;
    const close = (event) => {
      if (event.type === 'keydown' ? event.key === 'Escape'
        : !panel.current?.contains(event.target) && !trigger.current?.contains(event.target)) setRect(null);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [rect]);

  const toggle = (id) => {
    const next = chosen.includes(id) ? chosen.filter((item) => item !== id) : [...people.map((person) => person._id), id];
    onSave(next.length ? next : null);
  };

  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="people-cell"
        aria-label={`${label}: ${people.map((person) => person.fullName).join(', ') || 'nobody'}`}
        title={people.map((person) => person.fullName).join(', ')}
        disabled={disabled}
        onClick={() => { setSearch(''); setRect(rect ? null : trigger.current.getBoundingClientRect()); }}
      >
        {people.slice(0, 3).map((person) => <span className="board-avatar" key={person._id}>{initials(person.fullName)}</span>)}
        {people.length > 3 && <span className="board-avatar board-avatar-empty">+{people.length - 3}</span>}
        {!people.length && <span className="board-avatar board-avatar-empty"><Plus size={14} /></span>}
      </button>
      {rect && createPortal(
        <div
          ref={panel}
          className="board-popover board-assignee-popover"
          style={{
            position: 'fixed', zIndex: 99999, width: 260, maxHeight: 320, overflowY: 'auto', right: 'auto', transform: 'none',
            left: Math.max(12, Math.min(window.innerWidth - 272, rect.left + rect.width / 2 - 130)),
            ...(rect.top > 330 ? { bottom: window.innerHeight - rect.top + 6, top: 'auto' } : { top: rect.bottom + 6, bottom: 'auto' })
          }}
        >
          <div className="board-popover-title">Choose people</div>
          <div className="board-assignee-search"><Search size={14} /><input autoFocus aria-label="Search contacts" placeholder="Search contacts" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
          <p>Only the person in “Assigned To” gets messages about the task.</p>
          <div className="board-assignee-list">
            {contacts.filter((contact) => (contact.isActive || chosen.includes(contact._id)) && contact.fullName.toLowerCase().includes(search.toLowerCase())).map((contact) => (
              <button type="button" key={contact._id} aria-pressed={chosen.includes(contact._id)} onClick={() => toggle(contact._id)}>
                <span className="board-avatar">{initials(contact.fullName)}</span><span>{contact.fullName}</span>{chosen.includes(contact._id) && <Check size={15} />}
              </button>
            ))}
          </div>
        </div>,
        document.body
      )}
    </>
  );
};

export default PeopleCell;

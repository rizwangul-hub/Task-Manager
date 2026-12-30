import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import Button from '../ui/Button';
import FormField from '../ui/FormField';
import StatusOptions from '../ui/StatusOptions';
import { ACTIONS, DEFAULT_VALUES, HAS_TEXT, NO_VALUE, TASK_FIELDS, TRIGGERS, WORDS } from '../../utils/automations';
import { PRIORITY_OPTIONS } from '../../utils/taskOptions';

const FILLABLE = ['Text', 'Number', 'Date', 'Dropdown', 'Checkbox', 'Rating', 'Link'];
const COMPARABLE = ['Text', 'Number', 'Dropdown', 'Checkbox', 'Rating', 'People'];

/** The right control for a value of this field. With `any`, empty means every value. */
const ValueInput = ({ field, column, contacts, any, ...props }) => {
  const shared = { ...props, className: 'input-field' };
  const change = props.onChange;
  const pick = { ...shared, onChange: (event) => change(event.target.value) };
  if (field === 'status') return <select {...pick}>{any && <option value="">anything</option>}<StatusOptions current={props.value} /></select>;
  if (field === 'priority') return <select {...pick}>{any && <option value="">anything</option>}{PRIORITY_OPTIONS.map((option) => <option key={option}>{option}</option>)}</select>;
  if (field === 'assignedContact' || column?.type === 'People') {
    return (
      <select {...pick}>
        <option value="">{any ? 'anyone' : 'nobody'}</option>
        {contacts.filter((contact) => contact.isActive || contact._id === props.value).map((contact) => <option key={contact._id} value={contact._id}>{contact.fullName}{contact.isBoss ? ' (Boss)' : ''}</option>)}
      </select>
    );
  }
  if (column?.type === 'Dropdown') return <select {...pick}><option value="">{any ? 'anything' : 'empty'}</option>{column.options.map(({ label }) => <option key={label}>{label}</option>)}</select>;
  if (column?.type === 'Checkbox') return <select {...pick}>{any && <option value="">anything</option>}<option value="true">ticked</option><option value="false">not ticked</option></select>;
  if (column?.type === 'Rating') return <select {...pick}><option value="">{any ? 'anything' : 'empty'}</option>{[1, 2, 3, 4, 5].map((star) => <option key={star} value={star}>{star} of 5</option>)}</select>;
  const isNumber = column?.type === 'Number' || column?.type === 'Date';
  return <input {...pick} type={isNumber ? 'number' : 'text'} step={column?.type === 'Number' ? 'any' : 1} min={column?.type === 'Date' ? 0 : undefined} max={column?.type === 'Date' ? 365 : undefined} maxLength={200} placeholder={any ? 'anything' : column?.type === 'Date' ? 'days from now' : 'empty'} />;
};

const firstValue = (field, column) => (field === 'status' ? 'Done' : field === 'priority' ? 'High' : column?.type === 'Checkbox' ? 'true' : '');

const AutomationForm = ({ rule, contacts, projects, columns, onSave }) => {
  const [form, setForm] = useState(rule);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const own = columns.filter((column) => !column.project || column.project === form.project);
  const columnOf = (key) => own.find((column) => column.key === key);
  const dateColumns = own.filter(({ type }) => type === 'Date');
  const fillable = own.filter(({ type }) => FILLABLE.includes(type));
  const changing = own.filter(({ type }) => type !== 'Formula');
  const { trigger, conditions, actions } = form;

  const setTrigger = (change) => setForm((current) => ({ ...current, trigger: { ...current.trigger, ...change } }));
  const setRow = (list, index, change) => setForm((current) => ({ ...current, [list]: current[list].map((row, position) => (position === index ? { ...row, ...change } : row)) }));
  const removeRow = (list, index) => setForm((current) => ({ ...current, [list]: current[list].filter((_, position) => position !== index) }));
  const addRow = (list, row) => setForm((current) => ({ ...current, [list]: [...current[list], row] }));

  const chooseTrigger = (type) => setForm((current) => ({
    ...current,
    trigger: {
      type,
      value: type === 'status_changed' ? 'Done' : '',
      column: type === 'date_arrives' ? 'dueDate' : type === 'column_changed' ? changing[0]?.key || '' : '',
      days: 0
    }
  }));

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onSave(form);
    } catch (saveError) {
      setError(saveError.message || 'Could not save the automation.');
      setSaving(false);
    }
  };

  const actionValue = (action, index) => {
    const props = {
      className: 'input-field',
      'aria-label': `Value for action ${index + 1}`,
      value: action.value,
      required: true,
      onChange: (event) => setRow('actions', index, { value: event.target.value })
    };
    if (NO_VALUE.includes(action.type)) return null;
    if (action.type === 'set_status') return <select {...props}><StatusOptions current={action.value} /></select>;
    if (action.type === 'set_priority') return <select {...props}>{PRIORITY_OPTIONS.map((option) => <option key={option}>{option}</option>)}</select>;
    if (action.type === 'notify_contact' || action.type === 'assign_contact') {
      return (
        <select {...props}>
          <option value="">Choose a contact</option>
          {contacts.filter((contact) => contact.isActive).map((contact) => <option key={contact._id} value={contact._id}>{contact.fullName}{contact.isBoss ? ' (Boss)' : ''}</option>)}
        </select>
      );
    }
    if (action.type === 'move_to_board') {
      return <select {...props}><option value="">Choose a board</option>{projects.map((project) => <option key={project._id} value={project._id}>{project.name}</option>)}</select>;
    }
    if (action.type === 'set_column') {
      const column = columnOf(action.column);
      return (
        <>
          <select className="input-field" aria-label={`Column for action ${index + 1}`} required value={column ? action.column : ''} onChange={(event) => setRow('actions', index, { column: event.target.value, value: firstValue('', columnOf(event.target.value)) })}>
            <option value="">Choose a column</option>
            {fillable.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
          </select>
          {column && <ValueInput column={column} contacts={contacts} aria-label={`Value for action ${index + 1}`} value={action.value} onChange={(value) => setRow('actions', index, { value })} />}
        </>
      );
    }
    if (action.type === 'set_due_in_days') return <input {...props} type="number" min="0" max="365" />;
    return <input {...props} type="text" maxLength={action.type === 'create_item' ? 200 : 80} />;
  };

  return (
    <form className="form-stack automation-form" onSubmit={submit}>
      {error && <div className="form-error-banner" role="alert">{error}</div>}
      <FormField label="Name" required>
        <input className="input-field" maxLength={120} required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
      </FormField>
      <FormField label="Board">
        <select className="input-field" value={form.project} onChange={(event) => setForm({ ...form, project: event.target.value })}>
          <option value="">All boards</option>
          {projects.map((project) => <option key={project._id} value={project._id}>{project.name}</option>)}
        </select>
      </FormField>

      <div className="automation-line">
        <strong>When</strong>
        <select className="input-field" aria-label="Trigger" value={trigger.type} onChange={(event) => chooseTrigger(event.target.value)}>
          {TRIGGERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        {trigger.type === 'status_changed' && <ValueInput field="status" any contacts={contacts} aria-label="Trigger status" value={trigger.value} onChange={(value) => setTrigger({ value })} />}
        {trigger.type === 'priority_changed' && <ValueInput field="priority" any contacts={contacts} aria-label="Trigger priority" value={trigger.value} onChange={(value) => setTrigger({ value })} />}
        {trigger.type === 'column_changed' && (
          <>
            <select className="input-field" aria-label="Trigger column" required value={columnOf(trigger.column) ? trigger.column : ''} onChange={(event) => setTrigger({ column: event.target.value, value: '' })}>
              <option value="">Choose a column</option>
              {changing.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
            </select>
            {['Dropdown', 'Checkbox', 'Rating'].includes(columnOf(trigger.column)?.type) && <ValueInput column={columnOf(trigger.column)} any contacts={contacts} aria-label="Trigger value" value={trigger.value} onChange={(value) => setTrigger({ value })} />}
          </>
        )}
        {trigger.type === 'date_arrives' && (
          <>
            <select className="input-field" aria-label="Date column" required value={trigger.column === 'dueDate' || columnOf(trigger.column) ? trigger.column : ''} onChange={(event) => setTrigger({ column: event.target.value })}>
              <option value="">Choose a date</option>
              <option value="dueDate">Date of the task</option>
              {dateColumns.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
            </select>
            <span className="automation-days">
              <input className="input-field" type="number" min="0" max="365" aria-label="Number of days" value={Math.abs(trigger.days)} onChange={(event) => setTrigger({ days: Math.round(Number(event.target.value)) * (trigger.days < 0 ? -1 : 1) })} />
              <select className="input-field" aria-label="Before or after" value={form.isAfter || trigger.days < 0 ? 'after' : 'before'} onChange={(event) => { const isAfter = event.target.value === 'after'; setForm((current) => ({ ...current, isAfter, trigger: { ...current.trigger, days: Math.abs(current.trigger.days) * (isAfter ? -1 : 1) } })); }}>
                <option value="before">days before</option>
                <option value="after">days after</option>
              </select>
            </span>
          </>
        )}
      </div>
      {trigger.type === 'date_arrives' && <p className="automation-hint">0 is the day itself. It runs once for each task, around midday Pakistan time.</p>}

      {conditions.map((condition, index) => (
        <div className="automation-line" key={index}>
          <strong>{index ? 'And' : 'Only if'}</strong>
          <select
            className="input-field"
            aria-label={`Condition ${index + 1}`}
            required
            value={TASK_FIELDS.some(([key]) => key === condition.field) || columnOf(condition.field) ? condition.field : ''}
            onChange={(event) => setRow('conditions', index, { field: event.target.value, value: firstValue(event.target.value, columnOf(event.target.value)) })}
          >
            <option value="">Choose a column</option>
            {TASK_FIELDS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            {own.filter(({ type }) => COMPARABLE.includes(type)).map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
          </select>
          <select className="input-field automation-is" aria-label="Is or is not" value={condition.isNot ? 'not' : 'is'} onChange={(event) => setRow('conditions', index, { isNot: event.target.value === 'not' })}>
            <option value="is">is</option>
            <option value="not">is not</option>
          </select>
          <ValueInput field={condition.field} column={columnOf(condition.field)} contacts={contacts} aria-label={`Value for condition ${index + 1}`} value={condition.value} onChange={(value) => setRow('conditions', index, { value })} />
          <button type="button" className="board-icon-button" aria-label={`Remove condition ${index + 1}`} onClick={() => removeRow('conditions', index)}><Trash2 size={15} /></button>
        </div>
      ))}
      {conditions.length < 3 && <button type="button" className="automation-add" onClick={() => addRow('conditions', { field: 'status', isNot: false, value: 'Done' })}><Plus size={15} /> Add a condition</button>}

      {actions.map((action, index) => (
        <div className="automation-line" key={index}>
          <strong>Then</strong>
          <select className="input-field" aria-label={`Action ${index + 1}`} value={action.type} onChange={(event) => setRow('actions', index, { type: event.target.value, value: DEFAULT_VALUES[event.target.value] || '', column: '', text: '' })}>
            {ACTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          {actionValue(action, index)}
          {actions.length > 1 && (
            <button type="button" className="board-icon-button" aria-label={`Remove action ${index + 1}`} onClick={() => removeRow('actions', index)}><Trash2 size={15} /></button>
          )}
          {HAS_TEXT.includes(action.type) && (
            <textarea
              className="input-field automation-words"
              rows={2}
              maxLength={1000}
              required={action.type === 'post_update'}
              aria-label={`Words for action ${index + 1}`}
              placeholder={action.type === 'post_update' ? 'What should the update say?' : 'Your own message (optional)'}
              value={action.text}
              onChange={(event) => setRow('actions', index, { text: event.target.value })}
            />
          )}
        </div>
      ))}
      {actions.some(({ type }) => HAS_TEXT.includes(type) || type === 'create_item') && <p className="automation-hint">These words are filled in for you: {WORDS.join(' ')}</p>}
      {actions.some(({ type }) => type.startsWith('notify')) && <p className="automation-hint">Messages go by WhatsApp when it is connected, and by email when the contact has an address.</p>}
      <div className="automation-form-actions">
        {actions.length < 5 && <Button variant="secondary" icon={Plus} onClick={() => addRow('actions', { type: 'notify_assigned', value: '', column: '', text: '' })}>Add action</Button>}
        <Button type="submit" isLoading={saving}>Save automation</Button>
      </div>
    </form>
  );
};

export default AutomationForm;

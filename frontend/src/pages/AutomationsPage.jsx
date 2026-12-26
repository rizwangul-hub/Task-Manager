import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Pencil, Plus, Trash2, Zap } from 'lucide-react';
import PageContainer from '../components/layout/PageContainer';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import ErrorState from '../components/ui/ErrorState';
import FormField from '../components/ui/FormField';
import LoadingState from '../components/ui/LoadingState';
import Modal from '../components/ui/Modal';
import { boardService } from '../services/boardService';
import { contactService } from '../services/contactService';
import { projectService } from '../services/projectService';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import RepeatList from '../components/tasks/RepeatList';
import StatusOptions from '../components/ui/StatusOptions';
import { statusOf, useStatuses } from '../utils/statusStore';
import { PRIORITY_OPTIONS } from '../utils/taskOptions';

const TRIGGERS = [
  ['status_changed', 'a status changes to'],
  ['task_created', 'a task is created'],
  ['overdue', 'a task becomes overdue']
];
const ACTIONS = [
  ['notify_contact', 'message this contact'],
  ['notify_assigned', 'message the assigned person'],
  ['assign_contact', 'assign the task to'],
  ['set_status', 'set the status to'],
  ['set_priority', 'set the priority to'],
  ['move_to_group', 'move the task to group'],
  ['set_due_in_days', 'set the due date, in days from now'],
  ['add_subitem', 'add a subitem called'],
  ['archive', 'remove the task from the board']
];
const NO_VALUE = ['notify_assigned', 'archive'];
const DEFAULT_VALUES = { set_status: 'Done', set_priority: 'High', set_due_in_days: '3' };

const RECIPES = [
  { name: 'Tell the boss when work is done', trigger: { type: 'status_changed', value: 'Done' }, actions: [{ type: 'notify_contact', value: '' }] },
  { name: 'Raise overdue tasks and remind the person', trigger: { type: 'overdue', value: '' }, actions: [{ type: 'set_priority', value: 'Urgent' }, { type: 'notify_assigned', value: '' }] },
  { name: 'Move finished tasks to Completed', trigger: { type: 'status_changed', value: 'Done' }, actions: [{ type: 'move_to_group', value: 'Completed' }] },
  { name: 'Ask for help when a task is stuck', trigger: { type: 'status_changed', value: 'Stuck' }, actions: [{ type: 'set_priority', value: 'High' }, { type: 'notify_contact', value: '' }] },
  { name: 'Give every new task a due date', trigger: { type: 'task_created', value: '' }, actions: [{ type: 'set_due_in_days', value: '3' }] }
];

const labelOf = (list, key) => list.find(([value]) => value === key)?.[1] || key;

const AutomationsPage = () => {
  const { canManageBoard } = useAuth();
  const canManage = canManageBoard();
  useStatuses();
  const { toast } = useToast();
  const [automations, setAutomations] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [rules, people, boards] = await Promise.all([
        boardService.getAutomations(),
        contactService.getContacts({ status: 'all' }),
        projectService.getProjects({ limit: 100 })
      ]);
      setAutomations(rules.data.automations || []);
      setContacts(people.data.contacts || []);
      setProjects(boards.data.projects || []);
    } catch (loadError) {
      setError(loadError.message || 'Could not load automations.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { if (canManage) load(); }, [canManage, load]);

  if (!canManage) {
    return (
      <PageContainer title="Automations">
        <EmptyState icon={Zap} title="Managers only" description="Ask an admin or manager to set up automations." />
      </PageContainer>
    );
  }

  const openForm = (rule) => {
    setFormError('');
    setForm({
      _id: rule?._id,
      name: rule?.name || '',
      project: rule?.project?._id || '',
      trigger: { type: rule?.trigger.type || 'status_changed', value: rule ? rule.trigger.value : 'Done' },
      actions: (rule?.actions || [{ type: 'notify_contact', value: '' }]).map(({ type, value }) => ({ type, value }))
    });
  };
  const setAction = (index, change) => setForm((current) => ({
    ...current,
    actions: current.actions.map((action, position) => (position === index ? { ...action, ...change } : action))
  }));

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      const { _id, ...data } = form;
      if (_id) await boardService.updateAutomation(_id, data);
      else await boardService.createAutomation(data);
      toast.success('Automation saved.');
      setForm(null);
      await load();
    } catch (saveError) {
      setFormError(saveError.message || 'Could not save the automation.');
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (rule) => {
    try {
      const response = await boardService.toggleAutomation(rule._id, !rule.isActive);
      setAutomations((current) => current.map((item) => (item._id === rule._id ? response.data.automation : item)));
    } catch (toggleError) {
      toast.error(toggleError.message || 'Could not change the automation.');
    }
  };

  const remove = async (rule) => {
    if (!window.confirm(`Delete the automation "${rule.name}"?`)) return;
    try {
      await boardService.deleteAutomation(rule._id);
      setAutomations((current) => current.filter((item) => item._id !== rule._id));
      toast.success('Automation deleted.');
    } catch (removeError) {
      toast.error(removeError.message || 'Could not delete the automation.');
    }
  };

  const describeAction = ({ type, value }) => {
    const shown = ['notify_contact', 'assign_contact'].includes(type)
      ? contacts.find((contact) => contact._id === value)?.fullName || 'a missing contact'
      : type === 'set_status' ? statusOf(value).label : value;
    return `${labelOf(ACTIONS, type)}${NO_VALUE.includes(type) ? '' : ` ${shown}`}`;
  };

  const renderValue = (action, index) => {
    const props = {
      className: 'input-field',
      'aria-label': `Value for action ${index + 1}`,
      value: action.value,
      required: true,
      onChange: (event) => setAction(index, { value: event.target.value })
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
    if (action.type === 'set_due_in_days') return <input {...props} type="number" min="0" max="365" />;
    return <input {...props} type="text" maxLength={80} />;
  };

  return (
    <PageContainer
      title="Automations"
      subtitle="Let the board do the routine work: when something happens, do something else."
      actions={<Button icon={Plus} onClick={() => openForm(null)}>New automation</Button>}
    >
      <section className="automation-recipes" aria-label="Ready-made automations">
        {RECIPES.map((recipe) => (
          <button type="button" key={recipe.name} onClick={() => openForm(recipe)}><Zap size={16} /> {recipe.name}</button>
        ))}
      </section>

      {loading && <LoadingState message="Loading automations..." />}
      {error && <ErrorState title="Could not load automations" message={error} onRetry={load} />}
      {!loading && !error && automations.length === 0 && (
        <EmptyState icon={Zap} title="No automations yet" description="Pick a ready-made one above, or build your own." />
      )}
      {!loading && !error && automations.map((rule) => (
        <article className={`automation-card ${rule.isActive ? '' : 'is-off'}`} key={rule._id}>
          <label className="automation-switch">
            <input type="checkbox" checked={rule.isActive} onChange={() => toggle(rule)} aria-label={`${rule.name} is on`} />
            {rule.isActive ? 'On' : 'Off'}
          </label>
          <div className="automation-text">
            <h3>{rule.name}</h3>
            <p>
              When {labelOf(TRIGGERS, rule.trigger.type)}{rule.trigger.type === 'status_changed' ? ` ${rule.trigger.value ? statusOf(rule.trigger.value).label : 'anything'}` : ''} <ArrowRight size={13} aria-label="then" /> {rule.actions.map(describeAction).join(', then ')}
            </p>
            <small>
              {rule.project?.name || 'All boards'} · Ran {rule.runCount} {rule.runCount === 1 ? 'time' : 'times'}
              {rule.lastRunAt ? ` · Last run ${new Date(rule.lastRunAt).toLocaleString()}` : ''}
            </small>
            {rule.lastError && <small className="text-danger">Last problem: {rule.lastError}</small>}
          </div>
          <button type="button" className="board-icon-button" aria-label={`Edit ${rule.name}`} onClick={() => openForm(rule)}><Pencil size={15} /></button>
          <button type="button" className="board-icon-button" aria-label={`Delete ${rule.name}`} onClick={() => remove(rule)}><Trash2 size={15} /></button>
        </article>
      ))}

      <RepeatList />

      <Modal isOpen={Boolean(form)} onClose={() => setForm(null)} title={form?._id ? 'Edit automation' : 'New automation'} maxWidth="640px">
        {form && (
          <form className="form-stack" onSubmit={save}>
            {formError && <div className="form-error-banner">{formError}</div>}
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
              <select className="input-field" aria-label="Trigger" value={form.trigger.type} onChange={(event) => setForm({ ...form, trigger: { type: event.target.value, value: event.target.value === 'status_changed' ? 'Done' : '' } })}>
                {TRIGGERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              {form.trigger.type === 'status_changed' && (
                <select className="input-field" aria-label="Trigger status" value={form.trigger.value} onChange={(event) => setForm({ ...form, trigger: { ...form.trigger, value: event.target.value } })}>
                  <option value="">anything</option>
                  <StatusOptions current={form.trigger.value} />
                </select>
              )}
            </div>
            {form.actions.map((action, index) => (
              <div className="automation-line" key={index}>
                <strong>Then</strong>
                <select className="input-field" aria-label={`Action ${index + 1}`} value={action.type} onChange={(event) => setAction(index, { type: event.target.value, value: DEFAULT_VALUES[event.target.value] || '' })}>
                  {ACTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                {renderValue(action, index)}
                {form.actions.length > 1 && (
                  <button type="button" className="board-icon-button" aria-label={`Remove action ${index + 1}`} onClick={() => setForm({ ...form, actions: form.actions.filter((_, position) => position !== index) })}><Trash2 size={15} /></button>
                )}
              </div>
            ))}
            {form.actions.some(({ type }) => type.startsWith('notify')) && <p className="automation-hint">Messages go by WhatsApp when it is connected, and by email when the contact has an address.</p>}
            <div className="automation-form-actions">
              {form.actions.length < 5 && <Button variant="secondary" icon={Plus} onClick={() => setForm({ ...form, actions: [...form.actions, { type: 'notify_assigned', value: '' }] })}>Add action</Button>}
              <Button type="submit" isLoading={saving}>Save automation</Button>
            </div>
          </form>
        )}
      </Modal>
    </PageContainer>
  );
};

export default AutomationsPage;

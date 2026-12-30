import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowRight, Copy, History, Pencil, Plus, Trash2, Zap } from 'lucide-react';
import PageContainer from '../components/layout/PageContainer';
import AutomationForm from '../components/automations/AutomationForm';
import AutomationHistory from '../components/automations/AutomationHistory';
import RepeatList from '../components/tasks/RepeatList';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import ErrorState from '../components/ui/ErrorState';
import LoadingState from '../components/ui/LoadingState';
import Modal from '../components/ui/Modal';
import { boardService } from '../services/boardService';
import { contactService } from '../services/contactService';
import { projectService } from '../services/projectService';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../hooks/useToast';
import { ACTIONS, NO_VALUE, RECIPES, TASK_FIELDS, TRIGGERS, daysText, labelOf } from '../utils/automations';
import { statusOf, useStatuses } from '../utils/statusStore';

const TABS = [['mine', 'Automations'], ['ready', 'Ready-made'], ['history', 'Run history'], ['repeats', 'Repeating tasks']];

const AutomationsPage = () => {
  const { canManageBoard } = useAuth();
  const canManage = canManageBoard();
  useStatuses();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const boardId = searchParams.get('board') || '';
  const [tab, setTab] = useState('mine');
  const [automations, setAutomations] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [projects, setProjects] = useState([]);
  const [columns, setColumns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null);
  const [historyOf, setHistoryOf] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [rules, people, boards, cells] = await Promise.all([
        boardService.getAutomations(),
        contactService.getContacts({ status: 'all' }),
        projectService.getProjects({ limit: 100 }),
        boardService.getColumns()
      ]);
      setAutomations(rules.data.automations || []);
      setContacts(people.data.contacts || []);
      setProjects(boards.data.projects || []);
      setColumns(cells.data.columns || []);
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

  // Without an _id it starts a new rule, from a ready-made one or a copy
  const openForm = (rule) => setForm({
    _id: rule?._id,
    name: rule?.name || '',
    project: rule?.project?._id || (rule?._id ? '' : boardId),
    trigger: {
      type: rule?.trigger.type || 'status_changed',
      value: rule ? rule.trigger.value || '' : 'Done',
      column: rule?.trigger.column || '',
      days: rule?.trigger.days || 0
    },
    conditions: (rule?.conditions || []).map(({ field, isNot, value }) => ({ field, isNot: Boolean(isNot), value: value || '' })),
    actions: (rule?.actions || [{ type: 'notify_contact' }]).map(({ type, value, column, text }) => ({ type, value: value || '', column: column || '', text: text || '' }))
  });

  const save = async ({ _id, name, project, trigger, conditions, actions }) => {
    const data = { name, project, trigger, conditions, actions };
    if (_id) await boardService.updateAutomation(_id, data);
    else await boardService.createAutomation(data);
    toast.success('Automation saved.');
    setForm(null);
    setTab('mine');
    await load();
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

  const columnOf = (key) => columns.find((column) => column.key === key);
  const columnName = (key) => (key === 'dueDate' ? 'the date of the task' : columnOf(key)?.label || 'a missing column');
  const contactName = (value) => contacts.find((contact) => contact._id === value)?.fullName || 'a missing contact';
  const cellText = (key, value) => {
    const type = columnOf(key)?.type;
    if (type === 'Checkbox') return value === 'true' ? 'ticked' : 'not ticked';
    if (!value) return 'empty';
    if (type === 'Date') return `${value} days from now`;
    return type === 'People' ? contactName(value) : value;
  };

  const describeTrigger = ({ type, value, column, days }) => {
    if (type === 'status_changed') return `a status changes to ${value ? statusOf(value).label : 'anything'}`;
    if (type === 'priority_changed') return `the priority changes to ${value || 'anything'}`;
    if (type === 'column_changed') return `${columnName(column)} changes${value ? ` to ${cellText(column, value)}` : ''}`;
    if (type === 'date_arrives') return days ? `it is ${daysText(days)} ${columnName(column)}` : `${columnName(column)} arrives`;
    return labelOf(TRIGGERS, type);
  };
  const describeCondition = ({ field, isNot, value }) => {
    const shown = field === 'status' ? statusOf(value).label
      : field === 'assignedContact' ? (value ? contactName(value) : 'nobody')
        : TASK_FIELDS.some(([key]) => key === field) ? value : cellText(field, value);
    return `${TASK_FIELDS.some(([key]) => key === field) ? labelOf(TASK_FIELDS, field) : columnName(field)} is ${isNot ? 'not ' : ''}${shown}`;
  };
  const describeAction = ({ type, value, column }) => {
    if (type === 'set_column') return `set ${columnName(column)} to ${cellText(column, value)}`;
    const shown = ['notify_contact', 'assign_contact'].includes(type) ? contactName(value)
      : type === 'set_status' ? statusOf(value).label
        : type === 'move_to_board' ? projects.find((project) => project._id === value)?.name || 'a missing board' : value;
    return `${labelOf(ACTIONS, type)}${NO_VALUE.includes(type) ? '' : ` ${shown}`}`;
  };

  // A rule for all boards also works on this one
  const shown = automations.filter((rule) => !boardId || !rule.project || rule.project._id === boardId);

  return (
    <PageContainer
      title="Automations"
      subtitle="Let the board do the routine work: when something happens, do something else."
      actions={<Button icon={Plus} onClick={() => openForm(null)}>New automation</Button>}
    >
      <div className="board-tabs automation-tabs" role="group" aria-label="Automations">
        {TABS.map(([key, label]) => (
          <button type="button" key={key} className={tab === key ? 'active' : ''} aria-pressed={tab === key} onClick={() => setTab(key)}>
            {label}{key === 'mine' && !loading && !error ? ` (${shown.length})` : ''}
          </button>
        ))}
      </div>

      {tab === 'mine' && (
        <>
          <select className="filter-select automation-board" aria-label="Show the automations of a board" value={boardId} onChange={(event) => setSearchParams(event.target.value ? { board: event.target.value } : {}, { replace: true })}>
            <option value="">All boards</option>
            {projects.map((project) => <option key={project._id} value={project._id}>{project.name}</option>)}
          </select>
          {loading && <LoadingState message="Loading automations..." />}
          {error && <ErrorState title="Could not load automations" message={error} onRetry={load} />}
          {!loading && !error && shown.length === 0 && (
            <EmptyState icon={Zap} title="No automations yet" description="Pick a ready-made one, or build your own." actionLabel="See ready-made ones" onAction={() => setTab('ready')} />
          )}
          {!loading && !error && shown.map((rule) => (
            <article className={`automation-card ${rule.isActive ? '' : 'is-off'}`} key={rule._id}>
              <input type="checkbox" className="alert-switch" checked={rule.isActive} onChange={() => toggle(rule)} aria-label={`${rule.name} is on`} />
              <div className="automation-text">
                <h3>{rule.name}</h3>
                <p>
                  When {describeTrigger(rule.trigger)}{rule.conditions?.length > 0 && `, only if ${rule.conditions.map(describeCondition).join(' and ')}`} <ArrowRight size={13} aria-label="then" /> {rule.actions.map(describeAction).join(', then ')}
                </p>
                <small>
                  {rule.project?.name || 'All boards'} · Ran {rule.runCount} {rule.runCount === 1 ? 'time' : 'times'}
                  {rule.lastRunAt ? ` · Last run ${new Date(rule.lastRunAt).toLocaleString()}` : ''}
                </small>
                {rule.lastError && <small className="text-danger">Last problem: {rule.lastError}</small>}
              </div>
              <div className="automation-tools">
                <button type="button" className="board-icon-button" title="History" aria-label={`History of ${rule.name}`} onClick={() => setHistoryOf(rule)}><History size={16} /></button>
                <button type="button" className="board-icon-button" title="Copy" aria-label={`Copy ${rule.name}`} onClick={() => openForm({ ...rule, _id: undefined, name: `${rule.name} (copy)`.slice(0, 120) })}><Copy size={16} /></button>
                <button type="button" className="board-icon-button" title="Edit" aria-label={`Edit ${rule.name}`} onClick={() => openForm(rule)}><Pencil size={16} /></button>
                <button type="button" className="board-icon-button" title="Delete" aria-label={`Delete ${rule.name}`} onClick={() => remove(rule)}><Trash2 size={16} /></button>
              </div>
            </article>
          ))}
        </>
      )}

      {tab === 'ready' && RECIPES.map(([group, recipes]) => (
        <section key={group} aria-label={group}>
          <h2 className="automation-group">{group}</h2>
          <div className="automation-recipes">
            {recipes.map((recipe) => (
              <button type="button" key={recipe.name} disabled={loading} onClick={() => openForm(recipe)}><Zap size={16} /> {recipe.name}</button>
            ))}
          </div>
        </section>
      ))}

      {tab === 'history' && <AutomationHistory />}
      {tab === 'repeats' && <RepeatList />}

      <Modal isOpen={Boolean(form)} onClose={() => setForm(null)} title={form?._id ? 'Edit automation' : 'New automation'} maxWidth="720px">
        {form && <AutomationForm rule={form} contacts={contacts} projects={projects} columns={columns} onSave={save} />}
      </Modal>
      <Modal isOpen={Boolean(historyOf)} onClose={() => setHistoryOf(null)} title={historyOf?.name || ''} maxWidth="640px">
        {historyOf && <AutomationHistory key={historyOf._id} automationId={historyOf._id} />}
      </Modal>
    </PageContainer>
  );
};

export default AutomationsPage;

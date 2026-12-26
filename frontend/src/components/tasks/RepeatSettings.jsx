import React, { useCallback, useEffect, useState } from 'react';
import { Repeat } from 'lucide-react';
import Button from '../ui/Button';
import { boardService } from '../../services/boardService';
import { useToast } from '../../hooks/useToast';
import { describeRepeat } from '../../utils/taskOptions';
import { formatDate } from '../../utils/date';

const tomorrow = () => new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const EMPTY = () => ({ frequency: 'week', interval: 1, nextDate: tomorrow(), dueInDays: 0 });

const RepeatSettings = ({ task }) => {
  const { toast } = useToast();
  const [schedule, setSchedule] = useState(null);
  const [form, setForm] = useState(null);
  const [state, setState] = useState('loading');

  const show = (saved) => {
    setSchedule(saved);
    setForm(null);
    setState('ready');
  };
  const load = useCallback(async () => {
    try {
      show((await boardService.getRepeat(task._id)).data.schedule);
    } catch {
      setState('error');
    }
  }, [task._id]);
  useEffect(() => { load(); }, [load]);

  const save = async (event) => {
    event.preventDefault();
    setState('saving');
    try {
      const response = await boardService.saveRepeat(task._id, { ...form, interval: Number(form.interval), dueInDays: Number(form.dueInDays) });
      show(response.data.schedule);
      toast.success('Repeat saved.');
    } catch (error) {
      setState('ready');
      toast.error(error.message || 'Could not save the repeat.');
    }
  };
  const stop = async () => {
    if (!window.confirm('Stop repeating this task? Tasks already created stay on the board.')) return;
    try {
      await boardService.stopRepeat(schedule._id);
      show(null);
      toast.success('The task no longer repeats.');
    } catch (error) {
      toast.error(error.message || 'Could not stop the repeat.');
    }
  };

  const field = (name) => ({ value: form[name], onChange: (event) => setForm({ ...form, [name]: event.target.value }) });

  return (
    <div className="overview-section">
      <h4 className="section-label"><Repeat size={14} aria-hidden="true" /> Repeat</h4>
      <div className="task-desc-box">
        {state === 'loading' && <p className="text-muted">Loading...</p>}
        {state === 'error' && <p className="text-danger">Could not load the repeat. <button type="button" onClick={load}>Try again</button></p>}
        {!form && ['ready', 'saving'].includes(state) && (
          <div className="repeat-summary">
            <span>
              {schedule
                ? <><strong>{describeRepeat(schedule)}</strong> · Next copy on {formatDate(schedule.nextDate)} · Copied from {schedule.task?.taskKey || 'the original'}</>
                : 'This task does not repeat.'}
              {schedule?.lastError && <small className="text-danger">Last problem: {schedule.lastError}</small>}
            </span>
            <Button size="sm" variant="secondary" onClick={() => setForm(schedule
              ? { frequency: schedule.frequency, interval: schedule.interval, dueInDays: schedule.dueInDays, nextDate: schedule.nextDate.slice(0, 10) }
              : EMPTY())}>{schedule ? 'Change' : 'Repeat this task'}</Button>
            {schedule && <Button size="sm" variant="secondary" onClick={stop}>Stop</Button>}
          </div>
        )}
        {form && (
          <form className="repeat-form" onSubmit={save}>
            <label>Repeat
              <select className="input-field" {...field('frequency')}>
                <option value="day">Daily</option>
                <option value="weekday">Every weekday (Mon to Fri)</option>
                <option value="week">Weekly</option>
                <option value="month">Monthly</option>
              </select>
            </label>
            {form.frequency !== 'weekday' && (
              <label>Every
                <span className="repeat-number"><input className="input-field" type="number" min="1" max="30" required {...field('interval')} /> {form.frequency}{Number(form.interval) === 1 ? '' : 's'}</span>
              </label>
            )}
            <label>Next copy on
              <input className="input-field" type="date" required min={new Date().toISOString().slice(0, 10)} {...field('nextDate')} />
            </label>
            <label>Due after
              <span className="repeat-number"><input className="input-field" type="number" min="0" max="60" required {...field('dueInDays')} /> days</span>
            </label>
            <p className="automation-hint">On that date a new task is created with the same person, group and subitems. The person is told by email and WhatsApp.</p>
            <div className="automation-form-actions">
              <Button size="sm" variant="secondary" onClick={() => setForm(null)}>Cancel</Button>
              <Button size="sm" type="submit" isLoading={state === 'saving'}>Save repeat</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default RepeatSettings;

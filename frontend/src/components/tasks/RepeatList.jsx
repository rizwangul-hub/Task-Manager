import React, { useEffect, useState } from 'react';
import { Repeat } from 'lucide-react';
import Button from '../ui/Button';
import { boardService } from '../../services/boardService';
import { useToast } from '../../hooks/useToast';
import { describeRepeat } from '../../utils/taskOptions';
import { formatDate } from '../../utils/date';

const RepeatList = () => {
  const { toast } = useToast();
  const [schedules, setSchedules] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    boardService.getRepeats()
      .then((response) => setSchedules(response.data.schedules))
      .catch((loadError) => setError(loadError.message || 'Could not load repeating tasks.'));
  }, []);

  const stop = async (schedule) => {
    if (!window.confirm(`Stop repeating "${schedule.task?.title || 'this task'}"?`)) return;
    try {
      await boardService.stopRepeat(schedule._id);
      setSchedules((current) => current.filter((item) => item._id !== schedule._id));
    } catch (stopError) {
      toast.error(stopError.message || 'Could not stop the repeat.');
    }
  };

  return (
    <section className="repeat-list">
      <h2>Repeating tasks</h2>
      {error && <p className="text-danger">{error}</p>}
      {!error && !schedules.length && <p className="automation-hint">None yet. Open a task and choose &quot;Repeat this task&quot;.</p>}
      {schedules.map((schedule) => (
        <article className="automation-card" key={schedule._id}>
          <Repeat size={18} aria-hidden="true" />
          <div className="automation-text">
            <h3>{schedule.task?.title || 'Missing task'}</h3>
            <small>{describeRepeat(schedule)} · Next copy on {formatDate(schedule.nextDate)} · Created {schedule.runCount} so far{schedule.task?.isArchived ? ' · The original was removed from the board' : ''}</small>
            {schedule.lastError && <small className="text-danger">Last problem: {schedule.lastError}</small>}
          </div>
          <Button size="sm" variant="secondary" onClick={() => stop(schedule)}>Stop</Button>
        </article>
      ))}
    </section>
  );
};

export default RepeatList;

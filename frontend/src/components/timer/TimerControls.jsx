import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Play, Square } from 'lucide-react';
import { useTimer } from '../../context/timerContextDef';
import { formatMinutesToHours } from '../../utils/date';

const Clock = ({ since }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const two = (value) => String(value).padStart(2, '0');
  return <span className="timer-clock">{Math.floor(seconds / 3600)}:{two(Math.floor(seconds / 60) % 60)}:{two(seconds % 60)}</span>;
};

/** Start or stop button of one task, with its total or the running clock. */
export const TaskTimer = ({ task, disabled }) => {
  const { timer, busy, start, stop } = useTimer();
  const isRunning = timer?.task._id === task._id;
  return (
    <span className={`task-timer ${isRunning ? 'is-running' : ''}`}>
      {(!disabled || isRunning) && (
        <button
          type="button"
          disabled={busy}
          aria-label={`${isRunning ? 'Stop' : 'Start'} timer for ${task.title}`}
          title={isRunning ? 'Stop and save the time' : 'Start timer'}
          onClick={() => (isRunning ? stop() : start(task._id))}
        >
          {isRunning ? <Square size={11} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
        </button>
      )}
      {isRunning ? <Clock since={timer.startedAt} /> : <span>{formatMinutesToHours(task.totalTimeSpentMinutes)}</span>}
    </span>
  );
};

/** Shown in the top bar on every page while a timer runs. */
export const RunningTimerPill = () => {
  const navigate = useNavigate();
  const { timer, busy, stop } = useTimer();
  if (!timer) return null;
  return (
    <div className="timer-pill" role="group" aria-label="Running timer">
      <button type="button" className="timer-pill-task" title={timer.task.title} onClick={() => navigate(`/all-tasks?task=${timer.task._id}`)}>
        <Clock since={timer.startedAt} /> <span className="timer-pill-title">{timer.task.title || 'Task'}</span>
      </button>
      <button type="button" className="timer-pill-stop" disabled={busy} aria-label="Stop timer and save the time" title="Stop and save the time" onClick={stop}><Square size={11} fill="currentColor" /></button>
    </div>
  );
};

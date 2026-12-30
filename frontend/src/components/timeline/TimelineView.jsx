import React, { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { DEFAULT_GROUP, GROUP_COLORS, LABEL_HEX } from '../../utils/taskOptions';
import { statusOf, useStatuses } from '../../utils/statusStore';
import { isTaskOverdue } from '../../utils/date';

const DAY = 86_400_000;
const ZOOMS = [['2 weeks', 14], ['6 weeks', 42], ['3 months', 91]];
// Dates are saved as the start of a day in UTC, so count whole UTC days
const dayOf = (value) => Math.floor(new Date(value).getTime() / DAY);
const isoOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);
const label = (day, options = { day: 'numeric', month: 'short' }) => new Date(day * DAY).toLocaleDateString(undefined, { ...options, timeZone: 'UTC' });
const today = () => {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY;
};
const spanOf = (task) => {
  if (!task.startDate && !task.dueDate) return null;
  const end = dayOf(task.dueDate || task.startDate);
  return { start: Math.min(end, dayOf(task.startDate || task.dueDate)), end };
};
const shift = ({ start, end }, mode, days) => {
  if (mode === 'start') return { start: Math.min(end, start + days), end };
  if (mode === 'end') return { start, end: Math.max(start, end + days) };
  return { start: start + days, end: end + days };
};

/** Only the dates that really changed; a task with one date stays a one-date task when it is moved. */
const changesFor = (task, span, next) => {
  const changes = {};
  const isRange = next.start !== next.end || Boolean(task.startDate && task.dueDate);
  if (next.end !== span.end || (isRange && !task.dueDate)) changes.dueDate = isoOf(next.end);
  if (isRange && (next.start !== span.start || !task.startDate)) changes.startDate = isoOf(next.start);
  if (!isRange && task.startDate) return next.start === span.start ? {} : { startDate: isoOf(next.start) };
  return changes;
};

const TimelineView = ({ tasks = [], groupMeta = [], onSelectTask, onDateChange, canEdit = () => false }) => {
  useStatuses();
  const [length, setLength] = useState(14);
  const [first, setFirst] = useState(() => today() - 3);
  const [drag, setDrag] = useState(null);
  const dragRef = useRef(null);
  const movedRef = useRef(false);
  const now = today();
  const last = first + length - 1;

  const groups = useMemo(() => {
    const byTitle = new Map(groupMeta.map(({ title }) => [title, []]));
    tasks.forEach((task) => {
      const title = task.groupTitle || DEFAULT_GROUP;
      if (!byTitle.has(title)) byTitle.set(title, []);
      byTitle.get(title).push(task);
    });
    return [...byTitle].filter(([, items]) => items.length).map(([title, items], index) => ({
      title,
      color: LABEL_HEX[groupMeta.find((group) => group.title === title)?.color || GROUP_COLORS[index % GROUP_COLORS.length]],
      items: [...items].sort((a, b) => (spanOf(a)?.start ?? Infinity) - (spanOf(b)?.start ?? Infinity) || 0)
    }));
  }, [tasks, groupMeta]);

  const change = (task, span, next) => {
    const changes = changesFor(task, span, next);
    if (Object.keys(changes).length) onDateChange(task, changes);
  };

  const beginDrag = (event, task, span, mode) => {
    if (event.button !== 0 || !canEdit(task) || !onDateChange) return;
    event.stopPropagation();
    const track = event.currentTarget.closest('.gantt-track');
    event.currentTarget.setPointerCapture(event.pointerId);
    movedRef.current = false;
    dragRef.current = { task, span, mode, x: event.clientX, dayWidth: track.clientWidth / length, days: 0 };
  };
  const moveDrag = (event) => {
    const current = dragRef.current;
    if (!current) return;
    const days = Math.round((event.clientX - current.x) / current.dayWidth);
    if (Math.abs(event.clientX - current.x) > 4) movedRef.current = true;
    if (days === current.days) return;
    current.days = days;
    setDrag({ id: current.task._id, span: shift(current.span, current.mode, days) });
  };
  const endDrag = () => {
    const current = dragRef.current;
    dragRef.current = null;
    setDrag(null);
    if (current?.days) change(current.task, current.span, shift(current.span, current.mode, current.days));
  };
  const cancelDrag = () => { dragRef.current = null; setDrag(null); };
  const dragEvents = (task, span, mode) => ({
    onPointerDown: (event) => beginDrag(event, task, span, mode),
    onPointerMove: moveDrag,
    onPointerUp: endDrag,
    onPointerCancel: cancelDrag
  });

  const renderBar = (task) => {
    const span = spanOf(task);
    const editable = canEdit(task) && Boolean(onDateChange);
    if (!span) {
      return editable ? (
        <button
          type="button"
          className="gantt-place"
          aria-label={`Set ${task.title} to today`}
          onClick={(event) => {
            // With the keyboard there is no position, so use today
            const box = event.currentTarget.getBoundingClientRect();
            const day = event.detail ? first + Math.floor(((event.clientX - box.left) / box.width) * length) : now;
            onDateChange(task, { dueDate: isoOf(Math.min(last, Math.max(first, day))) });
          }}
        >No date yet. Click a day to set it</button>
      ) : <span className="gantt-hint">No date</span>;
    }
    const shown = drag?.id === task._id ? drag.span : span;
    if (shown.end < first || shown.start > last) {
      const isBefore = shown.end < first;
      return (
        <button type="button" className={`gantt-outside ${isBefore ? '' : 'is-later'}`} onClick={() => setFirst(shown.start - 3)}>
          {isBefore && <ChevronLeft size={14} />}{label(shown.end)}{!isBefore && <ChevronRight size={14} />}
        </button>
      );
    }
    const start = Math.max(first, shown.start);
    const end = Math.min(last, shown.end);
    const status = statusOf(task.status);
    const dates = shown.start === shown.end ? label(shown.end) : `${label(shown.start)} – ${label(shown.end)}`;
    return (
      <div
        className={`gantt-bar status-color-${status.color} ${editable ? 'is-editable' : ''} ${drag?.id === task._id ? 'is-dragging' : ''} ${isTaskOverdue(task.dueDate, task.status) ? 'is-overdue' : ''}`}
        style={{ left: `${((start - first) / length) * 100}%`, width: `${((end - start + 1) / length) * 100}%` }}
        role="button"
        tabIndex={0}
        aria-label={`${task.title}, ${status.label}, ${dates}${editable ? '. Left and right arrow move it by a day, with Shift they change the due date' : ''}`}
        title={`${task.title}\n${status.label}\n${dates}`}
        {...dragEvents(task, span, 'move')}
        onClick={() => { if (!movedRef.current) onSelectTask(task); movedRef.current = false; }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') onSelectTask(task);
          const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
          if (!step || !editable) return;
          event.preventDefault();
          change(task, span, shift(span, event.shiftKey ? 'end' : 'move', step));
        }}
      >
        {editable && shown.start >= first && <span className="gantt-handle is-start" {...dragEvents(task, span, 'start')} />}
        <span className="gantt-bar-text">{drag?.id === task._id ? dates : task.title}</span>
        {editable && shown.end <= last && <span className="gantt-handle is-end" {...dragEvents(task, span, 'end')} />}
      </div>
    );
  };

  const ticks = Array.from({ length }, (_, index) => first + index);
  const isWeekend = (day) => [0, 6].includes(new Date(day * DAY).getUTCDay());
  const cells = ticks.map((day) => <i key={day} className={`${isWeekend(day) ? 'is-weekend' : ''} ${day === now ? 'is-today' : ''}`} />);
  const isMonday = (day) => new Date(day * DAY).getUTCDay() === 1;

  return (
    <div className="gantt">
      <div className="gantt-toolbar">
        <button type="button" className="board-tool-button" onClick={() => setFirst(now - 3)}>Today</button>
        <button type="button" className="board-tool-button" aria-label="Earlier" onClick={() => setFirst(first - Math.round(length / 2))}><ChevronLeft size={17} /></button>
        <button type="button" className="board-tool-button" aria-label="Later" onClick={() => setFirst(first + Math.round(length / 2))}><ChevronRight size={17} /></button>
        <strong>{label(first)} – {label(last, { day: 'numeric', month: 'short', year: 'numeric' })}</strong>
        <select className="filter-select" aria-label="Time range" value={length} onChange={(event) => setLength(Number(event.target.value))}>
          {ZOOMS.map(([name, days]) => <option key={days} value={days}>{name}</option>)}
        </select>
        {onDateChange && <span className="gantt-help">Drag a bar to move it, or its edge to make it longer.</span>}
      </div>
      <div className="gantt-scroll">
        <div className="gantt-grid">
          <div className="gantt-row gantt-head">
            <div className="gantt-name">Task</div>
            <div className="gantt-track">
              {ticks.map((day) => (
                <span key={day} className={`gantt-day ${day === now ? 'is-today' : ''}`}>
                  {length === 14 && <small>{label(day, { weekday: 'short' })}</small>}
                  {length === 14 ? new Date(day * DAY).getUTCDate() : isMonday(day) && <b>{label(day)}</b>}
                </span>
              ))}
            </div>
          </div>
          {groups.length === 0 && <p className="gantt-empty">No tasks here yet.</p>}
          {groups.map((group) => (
            <section key={group.title} style={{ '--group-color': group.color }}>
              <h3 className="gantt-group">{group.title}</h3>
              {group.items.map((task) => (
                <div className="gantt-row" key={task._id}>
                  <button type="button" className="gantt-name" title={task.title} onClick={() => onSelectTask(task)}><span>{task.title}</span></button>
                  <div className="gantt-track"><div className="gantt-cells" aria-hidden="true">{cells}</div>{renderBar(task)}</div>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};

export default TimelineView;

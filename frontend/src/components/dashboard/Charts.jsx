import React, { useEffect, useRef, useState } from 'react';
import { CATEGORIES, TREND_LINES, axisOf, barColor, formatNumber, percent, rowLabel, weekLabel } from '../../utils/dashboards';
import { statusOf } from '../../utils/statusStore';

/** A small box beside the pointer, or beside the part that has the keyboard focus. */
const useTip = () => {
  const [tip, setTip] = useState(null);
  const show = (content) => ({
    onPointerMove: (event) => setTip({ x: event.clientX, y: event.clientY, content }),
    onPointerLeave: () => setTip(null),
    onFocus: (event) => {
      if (!event.currentTarget.matches(':focus-visible')) return;
      const box = event.currentTarget.getBoundingClientRect();
      setTip({ x: box.left + box.width / 2, y: box.top, content });
    },
    onBlur: () => setTip(null)
  });
  const node = tip && (
    <div className="chart-tip" role="presentation" style={{ left: Math.min(Math.max(tip.x, 100), window.innerWidth - 100), top: tip.y }}>{tip.content}</div>
  );
  return [show, node, setTip];
};
const Tip = ({ value, label, color }) => <span>{color && <i style={{ background: color }} />}<strong>{value}</strong> {label}</span>;

const Legend = ({ entries, isLine = false }) => (
  <ul className={`chart-legend ${isLine ? 'is-line' : ''}`}>
    {entries.map(({ key, label, color, value }) => <li key={key}><i style={{ background: color }} /> {label}{value !== undefined && <strong>{value}</strong>}</li>)}
  </ul>
);

/** Every status in one bar, with the finished share in front. */
export const Battery = ({ rows, done, total, onOpen }) => {
  const [tip, tipNode] = useTip();
  return (
    <div className="chart-battery">
      <div className="battery-done"><strong>{percent(done, total)}</strong> done <span>{formatNumber(done)} of {formatNumber(total)} items</span></div>
      <div className="battery-bar">
        {rows.map((row) => (
          <button
            type="button" key={row.key} style={{ flexGrow: row.value, background: barColor('status', row.key) }}
            aria-label={`${row.label}: ${row.value} items, ${percent(row.value, total)}`} onClick={() => onOpen(row)}
            {...tip(<><Tip value={formatNumber(row.value)} label={row.label} color={barColor('status', row.key)} /><small>{percent(row.value, total)} of all items</small></>)}
          />
        ))}
      </div>
      <Legend entries={rows.map((row) => ({ key: row.key, label: statusOf(row.key).label, color: barColor('status', row.key), value: formatNumber(row.value) }))} />
      {tipNode}
    </div>
  );
};

/** Bars from left to right; months stand up, because time runs sideways. */
export const Bars = ({ rows, by, unit, onOpen }) => {
  const [tip, tipNode] = useTip();
  const highest = Math.max(...rows.map((row) => Math.abs(row.value)));
  const whole = rows.reduce((sum, row) => sum + row.value, 0);
  const isUpright = by === 'dueMonth';
  return (
    <div className={isUpright ? 'chart-columns' : 'chart-bars'}>
      {rows.map((row) => {
        const label = rowLabel(by, row);
        const length = `${(Math.abs(row.value) / highest) * 100}%`;
        const canShare = by !== 'person' && rows.every(({ value }) => value > 0);
        return (
          <button
            type="button" className="chart-bar" key={row.key} disabled={row.key === 'other'} onClick={() => onOpen(row)}
            aria-label={`${label}: ${formatNumber(row.value)} ${unit}`}
            {...tip(<><Tip value={formatNumber(row.value)} label={unit} /><small>{label}{canShare && `, ${percent(row.value, whole)}`}</small></>)}
          >
            <span className="bar-name">{label}</span>
            <span className="bar-track">
              <i style={{ [isUpright ? 'height' : 'width']: length, background: barColor(by, row.key) }} />
              <b>{formatNumber(row.value)}</b>
            </span>
          </button>
        );
      })}
      {tipNode}
    </div>
  );
};

/** Open work of each person, split into stuck, being worked on and to do. */
export const WorkloadBars = ({ rows, hidden, onOpen }) => {
  const [tip, tipNode] = useTip();
  const highest = Math.max(...rows.map((row) => row.total));
  return (
    <>
      <Legend entries={CATEGORIES} />
      <div className="chart-bars is-stacked">
        {rows.map((row) => (
          <div className="chart-bar" key={row.key}>
            <button type="button" className="bar-name" onClick={() => onOpen(row)}>{row.label}</button>
            <span className="bar-track">
              <span className="bar-stack" style={{ width: `${(row.total / highest) * 100}%` }}>
                {CATEGORIES.filter(({ key }) => row[key]).map(({ key, label, color }) => (
                  <button
                    type="button" key={key} style={{ flexGrow: row[key], background: color }} aria-label={`${row.label}, ${label}: ${row[key]} items`} onClick={() => onOpen(row, key, label)}
                    {...tip(<><Tip value={formatNumber(row[key])} label={label} color={color} /><small>{row.label}, {formatNumber(row.total)} open in all</small></>)}
                  />
                ))}
              </span>
              <b>{formatNumber(row.total)}</b>
            </span>
          </div>
        ))}
      </div>
      {hidden > 0 && <p className="widget-note">{hidden} more {hidden === 1 ? 'person has' : 'people have'} fewer items.</p>}
      {tipNode}
    </>
  );
};

const HEIGHT = 230;
const EDGE = { top: 12, right: 14, bottom: 26, left: 38 };

export const Trend = ({ rows }) => {
  const box = useRef(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState(null);
  const [, tipNode, setTip] = useTip();
  useEffect(() => {
    const watcher = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    watcher.observe(box.current);
    return () => watcher.disconnect();
  }, []);

  const steps = axisOf(Math.max(...rows.flatMap((row) => [row.added, row.finished])));
  const plotWidth = Math.max(0, width - EDGE.left - EDGE.right);
  const x = (index) => EDGE.left + (index / (rows.length - 1)) * plotWidth;
  const y = (value) => HEIGHT - EDGE.bottom - (value / steps.at(-1)) * (HEIGHT - EDGE.top - EDGE.bottom);
  const every = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor(plotWidth / 62))));

  const activate = (index) => {
    const row = rows[index];
    const area = box.current.getBoundingClientRect();
    setActive(index);
    setTip({
      x: area.left + x(index), y: area.top + EDGE.top + 8,
      content: <><small>Week of {weekLabel(row.key)}{index === rows.length - 1 && ' (so far)'}</small>{TREND_LINES.map((line) => <Tip key={line.key} value={formatNumber(row[line.key])} label={line.label} color={line.color} />)}</>
    });
  };
  const clear = () => { setActive(null); setTip(null); };
  const follow = (event) => {
    const place = event.clientX - box.current.getBoundingClientRect().left - EDGE.left;
    activate(Math.min(rows.length - 1, Math.max(0, Math.round((place / plotWidth) * (rows.length - 1)))));
  };
  const move = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    activate(Math.min(rows.length - 1, Math.max(0, (active ?? rows.length - 1) + step)));
  };

  return (
    <>
      <Legend entries={TREND_LINES} isLine />
      <div ref={box} className="chart-trend">
        {width > 0 && (
          <svg
            width={width} height={HEIGHT} role="img" tabIndex={0} onPointerMove={follow} onPointerLeave={clear} onKeyDown={move} onBlur={clear}
            aria-label={`Items per week for ${rows.length} weeks: ${rows.reduce((sum, row) => sum + row.added, 0)} added, ${rows.reduce((sum, row) => sum + row.finished, 0)} finished. Use the arrow keys to read each week.`}
          >
            {steps.map((step) => (
              <g key={step}>
                <line x1={EDGE.left} x2={width - EDGE.right} y1={y(step)} y2={y(step)} className={step ? 'trend-grid' : 'trend-base'} />
                <text x={EDGE.left - 8} y={y(step) + 4} textAnchor="end">{formatNumber(step)}</text>
              </g>
            ))}
            {rows.map((row, index) => (rows.length - 1 - index) % every === 0 && (
              <text key={row.key} x={x(index)} y={HEIGHT - 6} textAnchor={index === rows.length - 1 ? 'end' : 'middle'}>{weekLabel(row.key)}</text>
            ))}
            {active !== null && <line x1={x(active)} x2={x(active)} y1={EDGE.top} y2={HEIGHT - EDGE.bottom} className="trend-cross" />}
            {TREND_LINES.map(({ key, color }) => (
              <g key={key}>
                <polyline points={rows.map((row, index) => `${x(index)},${y(row[key])}`).join(' ')} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
                {[active ?? rows.length - 1].map((index) => <circle key={index} cx={x(index)} cy={y(rows[index][key])} r="4" fill={color} stroke="#fff" strokeWidth="2" />)}
              </g>
            ))}
          </svg>
        )}
      </div>
      {tipNode}
    </>
  );
};

/** The same numbers as a plain table. */
export const FiguresTable = ({ widget, result, unit }) => {
  const [head, body] = {
    battery: () => [['Status', 'Items', 'Share'], result.rows.map((row) => [row.label, formatNumber(row.value), percent(row.value, result.total)])],
    chart: () => [['Name', unit], result.rows.map((row) => [rowLabel(widget.by, row), formatNumber(row.value)])],
    workload: () => [['Person', ...CATEGORIES.map(({ label }) => label), 'All open'], result.rows.map((row) => [row.label, ...CATEGORIES.map(({ key }) => row[key]), row.total])],
    trend: () => [['Week of', 'Added', 'Finished'], result.rows.map((row) => [weekLabel(row.key), row.added, row.finished])]
  }[widget.type]();
  return (
    <div className="figures-table">
      <table>
        <thead><tr>{head.map((cell) => <th scope="col" key={cell}>{cell}</th>)}</tr></thead>
        <tbody>{body.map(([name, ...cells], index) => <tr key={index}><th scope="row">{name}</th>{cells.map((cell, place) => <td key={place}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
};


import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Copy, GripVertical, MoreHorizontal, Pencil, Table2, Trash2, BarChart3 } from 'lucide-react';
import { SIZES, describeWidget, formatNumber } from '../../utils/dashboards';
import { Bars, Battery, FiguresTable, Trend, WorkloadBars } from './Charts';
import ItemRows from './ItemRows';

const DashboardWidget = ({ widget, result, columns, canChange, isFirst, isLast, onChange, onEdit, onCopy, onDelete, onMove, onOpenItems, onOpenTask, dragProps }) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isTable, setIsTable] = useState(false);
  const [canDrag, setCanDrag] = useState(false);
  const menu = useRef(null);
  useEffect(() => {
    if (!isMenuOpen) return undefined;
    const close = (event) => { if (event.key === 'Escape' || (event.type === 'mousedown' && !menu.current?.contains(event.target))) setIsMenuOpen(false); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [isMenuOpen]);

  const run = (action) => () => { setIsMenuOpen(false); action(); };
  const unit = columns.find(({ key }) => key === widget.column)?.label || 'items';
  const hint = describeWidget(widget, columns);
  const hasTable = ['battery', 'chart', 'workload', 'trend'].includes(widget.type);
  const open = (title, where) => onOpenItems({ title: `${widget.title}: ${title}`, show: widget.show || 'all', ...where });

  const isEmpty = result && {
    number: false,
    battery: !result.total,
    chart: !result.rows?.length,
    workload: !result.rows?.length,
    trend: !result.rows?.some((row) => row.added || row.finished),
    items: !result.total
  }[widget.type];

  const body = () => {
    if (!result) return <p className="widget-empty">Loading...</p>;
    if (isEmpty) return <p className="widget-empty">{widget.type === 'items' ? 'Nothing here. All clear.' : 'No items to show yet.'}</p>;
    if (isTable && hasTable) return <FiguresTable widget={widget} result={result} unit={unit} />;
    switch (widget.type) {
      case 'number':
        return (
          <button type="button" className="widget-number" title="See the items" onClick={() => onOpenItems({ title: widget.title, show: widget.show })}>
            {formatNumber(result.value)}
          </button>
        );
      case 'battery': return <Battery {...result} onOpen={(row) => open(row.label, { by: 'status', key: row.key })} />;
      case 'chart': return <Bars rows={result.rows} by={widget.by} unit={unit} onOpen={(row) => open(row.label, { by: widget.by, key: row.key })} />;
      case 'workload': return <WorkloadBars {...result} onOpen={(row, category, label) => open(category ? `${row.label}, ${label.toLowerCase()}` : row.label, { show: 'open', by: 'person', key: row.key, ...(category ? { by2: 'category', key2: category } : {}) })} />;
      case 'trend': return <Trend rows={result.rows} />;
      default: return (
        <>
          <ItemRows items={result.items} onOpen={onOpenTask} />
          {result.total > result.items.length && <button type="button" className="alert-link" onClick={() => onOpenItems({ title: widget.title, show: widget.show })}>See all {formatNumber(result.total)}</button>}
        </>
      );
    }
  };

  return (
    <section className={`widget widget-${widget.size} is-${widget.type}`} aria-label={widget.title} draggable={canDrag} {...dragProps} onDragEnd={() => { setCanDrag(false); dragProps.onDragEnd?.(); }}>
      <header>
        {canChange && <span className="widget-grip" aria-hidden="true" title="Drag to move" onPointerDown={() => setCanDrag(true)} onPointerUp={() => setCanDrag(false)}><GripVertical size={15} /></span>}
        <h2 title={hint || undefined}>{widget.title}</h2>
        {(canChange || hasTable) && (
          <span className="widget-menu" ref={isMenuOpen ? menu : undefined}>
            <button type="button" className="board-icon-button" aria-label={`Options for ${widget.title}`} aria-expanded={isMenuOpen} onClick={() => setIsMenuOpen(!isMenuOpen)}><MoreHorizontal size={17} /></button>
            {isMenuOpen && (
              <div className="group-menu-panel">
                {hasTable && <button type="button" onClick={run(() => setIsTable(!isTable))}>{isTable ? <><BarChart3 size={15} /> Show as chart</> : <><Table2 size={15} /> Show as table</>}</button>}
                {canChange && (
                  <>
                    <button type="button" onClick={run(onEdit)}><Pencil size={15} /> Settings</button>
                    <button type="button" onClick={run(onCopy)}><Copy size={15} /> Make a copy</button>
                    <button type="button" disabled={isFirst} onClick={run(() => onMove(-1))}><ArrowLeft size={15} /> Move back</button>
                    <button type="button" disabled={isLast} onClick={run(() => onMove(1))}><ArrowRight size={15} /> Move forward</button>
                    <div className="widget-sizes" role="group" aria-label="Size">
                      {SIZES.map(([size, label]) => <button type="button" key={size} aria-pressed={widget.size === size} onClick={run(() => onChange({ size }))}>{label}</button>)}
                    </div>
                    <button type="button" onClick={run(onDelete)}><Trash2 size={15} /> Remove</button>
                  </>
                )}
              </div>
            )}
          </span>
        )}
      </header>
      <div className="widget-body">{body()}</div>
    </section>
  );
};

export default DashboardWidget;

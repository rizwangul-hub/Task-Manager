import { useCallback, useState } from 'react';

const scrollerOf = (element) => {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return document.scrollingElement;
};

/**
 * Dragging with the mouse, a pen or a finger. `find(x, y)` says what is under the pointer and
 * `drop(target)` runs at the end. The page redraws only when the target changes, not on every move.
 */
export const useBoardDrag = () => {
  const [drag, setDrag] = useState(null);

  const begin = useCallback((event, { kind, id, label, find, drop }) => {
    if (event.button !== 0) return;
    const handle = event.currentTarget;
    const { pointerId } = event;
    const start = { x: event.clientX, y: event.clientY };
    const scroller = scrollerOf(handle);
    const edge = scroller === document.scrollingElement ? 90 : scroller.getBoundingClientRect().top + 50;
    let point = start;
    let ghost = null;
    let target = null;
    let timer = null;

    const look = () => {
      const next = find(point.x, point.y);
      if (JSON.stringify(next) === JSON.stringify(target)) return;
      target = next;
      setDrag({ kind, id, target });
    };
    const move = (moveEvent) => {
      point = { x: moveEvent.clientX, y: moveEvent.clientY };
      if (!ghost) {
        if (Math.hypot(point.x - start.x, point.y - start.y) < 5) return;
        ghost = document.createElement('div');
        ghost.className = 'board-drag-ghost';
        ghost.textContent = label;
        document.body.append(ghost);
        setDrag({ kind, id, target: null });
        // Holding near the top or bottom scrolls the board along
        timer = setInterval(() => {
          const step = point.y < edge ? -14 : point.y > window.innerHeight - 60 ? 14 : 0;
          if (!step || kind === 'column') return;
          scroller.scrollBy(0, step);
          look();
        }, 20);
      }
      ghost.style.transform = `translate(${point.x + 14}px, ${point.y + 10}px)`;
      look();
    };
    const finish = (isDropped) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('lostpointercapture', cancel);
      window.removeEventListener('keydown', escape);
      clearInterval(timer);
      if (!ghost) return;
      ghost.remove();
      setDrag(null);
      if (isDropped && target) drop(target);
    };
    const up = () => finish(true);
    // Also when the browser takes over, such as for scrolling with a finger
    const cancel = () => finish(false);
    const escape = (keyEvent) => { if (keyEvent.key === 'Escape') finish(false); };

    handle.setPointerCapture(pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('lostpointercapture', cancel);
    window.addEventListener('keydown', escape);
  }, []);

  return { drag, begin };
};

export default useBoardDrag;

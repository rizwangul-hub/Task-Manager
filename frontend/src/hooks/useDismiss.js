import { useEffect, useRef } from 'react';

/** A ref for a small menu: a click elsewhere or Escape closes it, without closing what is behind it. */
export const useDismiss = (isOpen, onClose) => {
  const ref = useRef(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    if (!isOpen) return undefined;
    const outside = (event) => { if (!ref.current?.contains(event.target)) close.current(); };
    const escape = (event) => {
      if (event.key !== 'Escape') return;
      event.stopImmediatePropagation();
      close.current();
    };
    window.addEventListener('mousedown', outside);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('mousedown', outside);
      window.removeEventListener('keydown', escape, true);
    };
  }, [isOpen]);
  return ref;
};

export default useDismiss;

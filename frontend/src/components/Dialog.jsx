import { useEffect, useRef } from "react";

/** A native <dialog> driven by `open`. Content is only mounted while open, so forms start fresh each time. */
export function Dialog({ open, onClose, className = "dialog", children, ...rest }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={className}
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
      {...rest}
    >
      {open ? children : null}
    </dialog>
  );
}

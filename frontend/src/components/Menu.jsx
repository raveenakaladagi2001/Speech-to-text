import { useEffect, useRef } from "react";

/** A <details> dropdown that closes on outside click or Escape. `children` is a function receiving `close`. */
export function Menu({ summary, summaryProps, popClass = "menu-pop menu-list", children, ...rest }) {
  const ref = useRef(null);
  const close = () => { if (ref.current) ref.current.open = false; };
  useEffect(() => {
    const onClick = (e) => { if (ref.current?.open && !ref.current.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("click", onClick); document.removeEventListener("keydown", onKey); };
  }, []);
  return (
    <details ref={ref} className="menu" {...rest}>
      <summary {...summaryProps}>{summary}</summary>
      <div className={popClass}>{children(close)}</div>
    </details>
  );
}

import { useEffect, useRef } from "react";
import { Dialog } from "./Dialog.jsx";

export function ConfirmDialog({ request, onAnswer }) {
  const cancelRef = useRef(null);
  useEffect(() => { if (request) cancelRef.current?.focus(); }, [request]);
  return (
    <Dialog open={!!request} onClose={() => onAnswer(false)} className="dialog dialog-narrow" aria-labelledby="confirm-title" aria-describedby="confirm-message">
      <div className="dialog-body">
        <h2 id="confirm-title">{request?.title}</h2>
        <p id="confirm-message" className="muted">{request?.message}</p>
        <footer className="dialog-footer">
          <button type="button" className="btn btn-ghost" ref={cancelRef} onClick={() => onAnswer(false)}>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={() => onAnswer(true)}>{request?.okLabel}</button>
        </footer>
      </div>
    </Dialog>
  );
}

import { Icon } from "./Icon.jsx";

const ICON = { success: "check", error: "alert", warning: "alert", info: "info" };

export function Toasts({ toasts, dismiss }) {
  return (
    <div id="toasts" className="toasts" aria-live="polite" aria-atomic="false">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.type}${t.leaving ? " leaving" : ""}`} role={t.type === "error" ? "alert" : "status"}>
          <Icon name={ICON[t.type]} />
          <span className="toast-msg">
            {t.message}
            {t.action && (
              <>
                <br />
                <button type="button" className="toast-action" onClick={() => { dismiss(t.id); t.action.run(); }}>{t.action.label}</button>
              </>
            )}
          </span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => dismiss(t.id)}><Icon name="x" /></button>
        </div>
      ))}
    </div>
  );
}

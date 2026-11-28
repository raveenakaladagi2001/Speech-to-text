import { useApp } from "../AppContext.js";
import { copyText } from "../lib/clipboard.js";
import { downloadText, fmtDate, fmtDuration } from "../lib/format.js";
import { Dialog } from "./Dialog.jsx";
import { Icon, IconLabel } from "./Icon.jsx";
import { TtsButton } from "./TtsButton.jsx";

export function ViewerDialog({ item, onClose }) {
  const { langLabel, toast, editItem, deleteItems } = useApp();
  return (
    <Dialog open={!!item} onClose={onClose} className="dialog dialog-wide" aria-labelledby="viewer-title">
      {item && (
        <div className="dialog-body">
          <header className="dialog-header">
            <div>
              <h2 id="viewer-title">{item.title}</h2>
              <div id="viewer-meta" className="viewer-meta">
                <span className="badge">{langLabel(item.language)}</span>
                <span>{item.word_count.toLocaleString()} words</span>
                <span>{fmtDuration(item.duration_seconds)}</span>
                <span>{item.provider}</span>
                <span>{fmtDate(item.created_at)}</span>
              </div>
            </div>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
          </header>
          <div id="viewer-text" className="viewer-text" tabIndex={0}>{item.text}</div>
          <footer className="dialog-footer">
            <TtsButton id="viewer-speak" className="btn btn-ghost" ttsKey="viewer" text={item.text} language={item.language} />
            <button type="button" id="viewer-copy" className="btn btn-ghost" onClick={() => copyText(item.text, toast)}><IconLabel name="copy" label="Copy" /></button>
            <button type="button" id="viewer-download" className="btn btn-ghost" onClick={() => downloadText(item.title, item.text)}><IconLabel name="download" label="Download .txt" /></button>
            <span className="spacer" />
            <button type="button" id="viewer-delete" className="btn btn-ghost btn-danger-text" onClick={async () => { if (await deleteItems([item.id], item.title)) onClose(); }}>
              <IconLabel name="trash" label="Delete" />
            </button>
            <button type="button" id="viewer-edit" className="btn btn-primary" onClick={() => { onClose(); editItem(item); }}>
              <IconLabel name="edit" label="Edit" />
            </button>
          </footer>
        </div>
      )}
    </Dialog>
  );
}

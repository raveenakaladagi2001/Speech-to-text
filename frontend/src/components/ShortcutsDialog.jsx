import { Dialog } from "./Dialog.jsx";
import { Icon } from "./Icon.jsx";

export function ShortcutsDialog({ open, onClose }) {
  return (
    <Dialog open={open} onClose={onClose} className="dialog dialog-narrow" aria-labelledby="shortcuts-title">
      <div className="dialog-body">
        <header className="dialog-header">
          <h2 id="shortcuts-title">Keyboard shortcuts</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
        </header>
        <dl className="sc-list">
          <div><dt><kbd>Ctrl</kbd><kbd>K</kbd></dt><dd>Search and commands</dd></div>
          <div><dt><kbd>Space</kbd></dt><dd>Start / stop recording</dd></div>
          <div><dt><kbd>P</kbd></dt><dd>Pause / resume</dd></div>
          <div><dt><kbd>Ctrl</kbd><kbd>F</kbd></dt><dd>Find in transcript</dd></div>
          <div><dt><kbd>?</kbd></dt><dd>Show this list</dd></div>
          <div><dt><kbd>Esc</kbd></dt><dd>Close dialogs and menus</dd></div>
        </dl>
      </div>
    </Dialog>
  );
}

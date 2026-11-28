import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../AppContext.js";
import { api } from "../lib/api.js";
import { exportCsv } from "../lib/exportCsv.js";
import { fmtAgo } from "../lib/format.js";
import { Dialog } from "./Dialog.jsx";
import { Icon } from "./Icon.jsx";

/** Ctrl+K: jump anywhere, run an action, or search saved recordings. */
export function CommandPalette({ open, onClose }) {
  return (
    <Dialog open={open} onClose={onClose} className="dialog palette" aria-label="Command palette">
      {open && <PaletteBody onClose={onClose} />}
    </Dialog>
  );
}

function PaletteBody({ onClose }) {
  const app = useApp();
  const { showView, startRecording, pickFile, openEditor, openViewer, setThemeMode, resolvedTheme, openDiagnostics, openShortcuts, toast } = app;
  const [query, setQuery] = useState("");
  const [recordings, setRecordings] = useState([]);
  const [index, setIndex] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  const commands = useMemo(() => {
    const go = (v) => () => showView(v);
    return [
      { label: "Go to Home", icon: "text", hint: "Navigate", run: go("home") },
      { label: "Go to Live transcription", icon: "mic", hint: "Navigate", run: go("live") },
      { label: "Go to History", icon: "clock", hint: "Navigate", run: go("history") },
      { label: "Go to Settings", icon: "cog", hint: "Navigate", run: go("settings") },
      { label: "Start recording", icon: "mic", hint: "Action", run: startRecording },
      { label: "Upload audio file", icon: "upload", hint: "Action", run: pickFile },
      { label: "New text note", icon: "edit", hint: "Action", run: () => openEditor({}) },
      { label: "Export all as CSV", icon: "download", hint: "Action", run: () => exportCsv({ toast }).catch((e) => toast(e.message, "error")) },
      { label: "Toggle dark mode", icon: "moon", hint: "Appearance", run: () => setThemeMode(resolvedTheme === "dark" ? "light" : "dark") },
      { label: "Run a quick check", icon: "check", hint: "Help", run: openDiagnostics },
      { label: "Keyboard shortcuts", icon: "help", hint: "Help", run: openShortcuts },
    ].map((c) => ({ ...c, group: "Commands" }));
  }, [showView, startRecording, pickFile, openEditor, toast, setThemeMode, resolvedTheme, openDiagnostics, openShortcuts]);

  const q = query.trim().toLowerCase();
  const items = useMemo(() => {
    const cmds = commands.filter((c) => !q || c.label.toLowerCase().includes(q));
    const recs = q.length >= 2
      ? recordings.map((r) => ({ label: r.title, icon: "file", hint: fmtAgo(r.created_at), group: "Recordings", run: () => openViewer(r) }))
      : [];
    return [...recs, ...cmds];
  }, [commands, recordings, q, openViewer]);

  useEffect(() => {
    if (q.length < 2) { setRecordings([]); return undefined; }
    let cancelled = false;
    const t = setTimeout(() => {
      api(`/api/transcriptions?q=${encodeURIComponent(q)}&page_size=6&sort=newest`)
        .then((data) => { if (!cancelled) setRecordings(data.items); })
        .catch(() => { /* commands still work */ });
    }, 160);
    return () => { cancelled = true; clearTimeout(t); };
  }, [q]);

  useEffect(() => { setIndex(0); }, [q, recordings]);
  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => { listRef.current?.querySelector(".palette-item[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [index]);

  const run = (i) => {
    const item = items[i];
    if (!item) return;
    onClose();
    setTimeout(() => item.run(), 0);
  };
  const onKey = (e) => {
    const n = items.length;
    if (e.key === "ArrowDown") { e.preventDefault(); if (n) setIndex((index + 1) % n); }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (n) setIndex((index - 1 + n) % n); }
    else if (e.key === "Enter") { e.preventDefault(); run(index); }
  };

  let lastGroup = "";
  return (
    <div>
      <div className="palette-input">
        <span className="pi-ico" aria-hidden="true"><Icon name="search" /></span>
        <input
          id="palette-input" ref={inputRef} type="text" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list"
          aria-activedescendant={items.length ? `pal-${index}` : undefined} autoComplete="off" spellCheck={false}
          placeholder="Search recordings or type a command…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey}
        />
        <kbd>Esc</kbd>
      </div>
      <ul id="palette-list" ref={listRef} className="palette-list" role="listbox" aria-label="Results">
        {!items.length && <li className="palette-empty">No matches</li>}
        {items.map((it, i) => {
          const header = it.group !== lastGroup ? <li className="palette-group" role="presentation">{it.group}</li> : null;
          lastGroup = it.group;
          return (
            <Fragment key={`${it.group}-${i}`}>
              {header}
              <li id={`pal-${i}`} className="palette-item" role="option" aria-selected={i === index} onMouseMove={() => index !== i && setIndex(i)} onClick={() => run(i)}>
                <span className="pal-ico"><Icon name={it.icon} /></span>
                <span className="pal-label">{it.label}</span>
                <span className="pal-hint">{it.hint}</span>
              </li>
            </Fragment>
          );
        })}
      </ul>
      <div className="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> navigate</span><span><kbd>Enter</kbd> select</span></div>
    </div>
  );
}

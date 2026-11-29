import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppContext } from "./AppContext.js";
import { CommandPalette } from "./components/CommandPalette.jsx";
import { ConfirmDialog } from "./components/ConfirmDialog.jsx";
import { DiagnosticsDialog } from "./components/DiagnosticsDialog.jsx";
import { EditorDialog } from "./components/EditorDialog.jsx";
import { HistoryView } from "./components/HistoryView.jsx";
import { HomeView } from "./components/HomeView.jsx";
import { LiveView } from "./components/LiveView.jsx";
import { SettingsView } from "./components/SettingsView.jsx";
import { ShortcutsDialog } from "./components/ShortcutsDialog.jsx";
import { Sidebar } from "./components/Sidebar.jsx";
import { Toasts } from "./components/Toasts.jsx";
import { ViewerDialog } from "./components/ViewerDialog.jsx";
import { api, API_BASE } from "./lib/api.js";
import { store } from "./lib/store.js";
import { useLive } from "./lib/useLive.js";
import { useTTS } from "./lib/useTTS.js";

const VIEWS = ["home", "live", "history", "settings"];
const TITLES = { home: "Home", live: "Live transcription", history: "History", settings: "Settings" };
const fromHash = () => {
  const v = location.hash.slice(1);
  return VIEWS.includes(v) ? v : "home";
};

const loadPrefs = () => ({
  preview: store.get("preview") !== "0", // instant (simultaneous) words are ON unless the user or a safety check turned them off
  autosummary: store.get("autosummary") !== "0",
  hints: (store.get("hints") || "").slice(0, 600),
});

export default function App() {
  /* ------------------------------------------------------------ configuration from the backend */
  // The settings rarely change, so the last copy is kept in the browser: the app opens instantly even when the server is
  // slow or asleep, and the fresh copy replaces it as soon as it arrives.
  const [config, setConfig] = useState(() => {
    try { return JSON.parse(store.get("config:v1") || "null"); } catch { return null; }
  });
  const [configError, setConfigError] = useState(null);
  const loadConfig = useCallback(async () => {
    setConfigError(null);
    try {
      const fresh = await api("/api/config");
      setConfig(fresh);
      store.set("config:v1", JSON.stringify(fresh));
    } catch (e) {
      setConfigError(e.message);
    }
  }, []);
  useEffect(() => { loadConfig(); }, [loadConfig]);

  // Free hosting puts an idle server to sleep after ~15 minutes, and waking it takes up to a minute. While the page is
  // open and visible, a tiny request every 4 minutes keeps it awake so recording and Listen start right away.
  useEffect(() => {
    const ping = () => { if (document.visibilityState === "visible") fetch(`${API_BASE}/api/health`, { cache: "no-store" }).catch(() => {}); };
    const id = setInterval(ping, 4 * 60 * 1000);
    document.addEventListener("visibilitychange", ping);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", ping); };
  }, []);
  const languages = useMemo(() => new Map((config?.languages || []).map((l) => [l.code, l.label])), [config]);
  const langLabel = useCallback((code) => languages.get(code) || code, [languages]);

  /* ------------------------------------------------------------ toasts and confirmations */
  const [toasts, setToasts] = useState([]);
  const toastId = useRef(0);
  const dismissToast = useCallback((id) => {
    setToasts((list) => list.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 200);
  }, []);
  const toast = useCallback((message, type = "info", ms = 4500, action = null) => {
    const id = ++toastId.current;
    setToasts((list) => [...list, { id, message, type, action }]);
    if (ms) setTimeout(() => dismissToast(id), ms);
  }, [dismissToast]);

  const [confirmRequest, setConfirmRequest] = useState(null);
  const confirm = useCallback(
    ({ title, message, okLabel = "Delete" }) => new Promise((resolve) => setConfirmRequest({ title, message, okLabel, resolve })),
    [],
  );
  const answerConfirm = (value) => {
    setConfirmRequest((req) => { req?.resolve(value); return null; });
  };

  /* ------------------------------------------------------------ preferences and theme */
  const [prefs, setPrefs] = useState(loadPrefs);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const setPref = useCallback((key, value) => {
    store.set(key, typeof value === "boolean" ? (value ? "1" : "0") : value);
    setPrefs((p) => ({ ...p, [key]: value }));
  }, []);

  const [themeMode, setThemeModeState] = useState(() => {
    const t = store.get("theme");
    return t === "light" || t === "dark" ? t : "system";
  });
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setSystemDark(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  const resolvedTheme = themeMode === "system" ? (systemDark ? "dark" : "light") : themeMode;
  useEffect(() => { document.documentElement.dataset.theme = resolvedTheme; }, [resolvedTheme]);
  const setThemeMode = useCallback((mode) => { store.set("theme", mode); setThemeModeState(mode); }, []);

  /* ------------------------------------------------------------ navigation */
  const [view, setView] = useState(fromHash);
  const showView = useCallback((next) => {
    setView(next);
    history.replaceState(null, "", `#${next}`);
  }, []);
  useEffect(() => {
    const onHash = () => setView(fromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => { document.body.dataset.view = view; }, [view]);

  /* ------------------------------------------------------------ shared data version: bump to reload lists */
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const [selected, setSelected] = useState(() => new Set()); // ids ticked in the History view

  /* ------------------------------------------------------------ dialogs */
  const [editor, setEditor] = useState(null);
  const [viewerItem, setViewerItem] = useState(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [diag, setDiag] = useState({ open: false, run: 0 });
  const openEditor = useCallback((opts = {}) => setEditor({ ...opts, key: Date.now() }), []);
  const editItem = useCallback((item) => openEditor({ id: item.id, title: item.title, text: item.text, language: item.language, provider: item.provider }), [openEditor]);
  const openViewer = useCallback((item) => setViewerItem(item), []);
  const openDiagnostics = useCallback(() => setDiag((d) => ({ open: true, run: d.run + 1 })), []);
  const openShortcuts = useCallback(() => setShortcutsOpen(true), []);
  const openPalette = useCallback(() => setPaletteOpen(true), []);

  /* ------------------------------------------------------------ text-to-speech and live engine */
  const tts = useTTS({ toast, getLimit: () => config?.limits.tts_max_chars });

  const [language, setLanguageState] = useState(() => store.get("language") || "auto");
  useEffect(() => {
    if (config && !languages.has(language)) setLanguageState("auto");
  }, [config, languages, language]);
  const setLanguage = useCallback((code) => { store.set("language", code); setLanguageState(code); }, []);

  const live = useLive({
    config,
    language: () => language,
    prefs: () => prefsRef.current,
    setPref,
    toast,
    confirm,
    tts,
    openDiagnostics,
  });
  const fileInputRef = useRef(null);

  const startRecording = useCallback(() => { showView("live"); live.toggleRecording(); }, [live, showView]);
  const pickFile = useCallback(() => { showView("live"); fileInputRef.current?.click(); }, [showView]);

  const deleteItems = useCallback(async (ids, label) => {
    const ok = await confirm({
      title: ids.length > 1 ? `Delete ${ids.length} transcriptions?` : "Delete transcription?",
      message: ids.length > 1 ? "This cannot be undone." : `“${label}” will be permanently deleted.`,
    });
    if (!ok) return false;
    try {
      if (ids.length > 1) await api("/api/transcriptions/bulk-delete", { method: "POST", body: { ids } });
      else await api(`/api/transcriptions/${ids[0]}`, { method: "DELETE" });
      setSelected((s) => { const next = new Set(s); ids.forEach((i) => next.delete(i)); return next; });
      toast(ids.length > 1 ? `${ids.length} transcriptions deleted.` : "Transcription deleted.", "success");
      bump();
      return true;
    } catch (e) {
      toast(e.message, "error");
      return false;
    }
  }, [confirm, toast, bump]);

  /* ------------------------------------------------------------ global shortcuts: Ctrl+K and ? */
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (paletteOpen) setPaletteOpen(false);
        else if (!document.querySelector("dialog[open]")) setPaletteOpen(true);
        return;
      }
      if (e.key === "?" && !e.ctrlKey && !e.metaKey && !document.querySelector("dialog[open]") && !e.target.closest("input, textarea, select, [contenteditable]")) {
        e.preventDefault();
        setShortcutsOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [paletteOpen]);

  const ctx = {
    config, languages, langLabel, view, showView, version, bump, toast, confirm, tts,
    prefs, setPref, themeMode, setThemeMode, resolvedTheme, language, setLanguage,
    live, fileInputRef, startRecording, pickFile,
    openEditor, editItem, openViewer, deleteItems, openDiagnostics, openShortcuts, openPalette,
    selected, setSelected,
  };

  return (
    <AppContext.Provider value={ctx}>
      <a className="skip-link" href="#main">Skip to content</a>
      <div className="shell">
        <Sidebar config={config} configError={configError} view={view} showView={showView} />
        <div className="shell-main">
          <header className="topbar">
            <div className="crumbs"><span>Workspace</span><span className="sep" aria-hidden="true">/</span><strong id="crumb-page">{TITLES[view]}</strong></div>
            <RecordHint live={live} />
          </header>
          <main id="main" className="container">
            {config ? (
              <>
                <HomeView active={view === "home"} />
                <LiveView active={view === "live"} />
                <HistoryView active={view === "history"} />
                <SettingsView active={view === "settings"} />
              </>
            ) : (
              <section className="view">
                <div className="alert alert-warning">
                  <div>
                    <strong>{configError ? "Cannot reach the backend. " : "Connecting… "}</strong>
                    {configError ? `${configError} Start it with “python manage.py runserver” in the backend folder.` : ""}
                  </div>
                  {configError && <button type="button" className="btn btn-ghost btn-sm" onClick={loadConfig}>Try again</button>}
                </div>
              </section>
            )}
          </main>
        </div>
      </div>

      {config && (
        <>
          <EditorDialog editor={editor} onClose={() => setEditor(null)} />
          <ViewerDialog item={viewerItem} onClose={() => { setViewerItem(null); tts.stop(); }} />
          <DiagnosticsDialog open={diag.open} runToken={diag.run} onClose={() => setDiag((d) => ({ ...d, open: false }))} />
          <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
          <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        </>
      )}
      <ConfirmDialog request={confirmRequest} onAnswer={answerConfirm} />
      <Toasts toasts={toasts} dismiss={dismissToast} />
    </AppContext.Provider>
  );
}

/** The hint in the top bar that explains what the main action does right now. */
function RecordHint({ live }) {
  const touch = matchMedia("(pointer: coarse)").matches;
  const recording = live.status === "recording";
  const busy = live.status === "connecting" || live.status === "finalizing";
  if (live.status === "connecting" && live.stageText) return <p id="record-hint" className="top-hint">{live.stageText}</p>;
  return (
    <p id="record-hint" className="top-hint">
      {recording
        ? (touch ? "Listening… tap Stop to finish" : <>Listening… <kbd>Space</kbd> stop · <kbd>P</kbd> pause</>)
        : busy ? "Please wait…"
        : (touch ? "Tap Start recording to begin" : <>Click Start recording or press <kbd>Space</kbd></>)}
    </p>
  );
}

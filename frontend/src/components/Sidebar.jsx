import { useApp } from "../AppContext.js";
import { Icon } from "./Icon.jsx";

const TABS = [
  { id: "home", title: "Home", long: "Home", short: null, path: <><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10v9.5h13V10" /><path d="M10 19.5v-5h4v5" /></> },
  { id: "live", title: "Live transcription", long: "Live transcription", short: "Live", path: <><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z" /><path d="M19 11a7 7 0 0 1-14 0M12 18v3" /></> },
  { id: "history", title: "History", long: "History", short: null, path: <path d="M4 5h16M4 12h16M4 19h10" /> },
  {
    id: "settings", title: "Settings", long: "Settings", short: null,
    path: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></>,
  },
];

export function Sidebar({ config, configError, view, showView }) {
  const { openPalette, resolvedTheme, setThemeMode, live } = useApp();
  const provider = config?.provider;
  const badge = configError ? { text: "Offline", cls: "warn" }
    : provider ? { text: provider.ready ? provider.label : `${provider.label} · not configured`, cls: provider.ready ? "ok" : "warn" }
    : { text: "Connecting…", cls: "" };

  const onTabKey = (e, i) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const next = TABS[(i + d + TABS.length) % TABS.length].id;
    showView(next);
    requestAnimationFrame(() => document.getElementById(`tab-${next}`)?.focus());
  };

  return (
    <aside className="sidebar">
      <a className="side-brand" id="brand-link" href="#home" aria-label="Speech to Text home" onClick={(e) => { e.preventDefault(); showView("home"); }}>
        <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4" /></svg></span>
        <span className="brand-name">Speech to Text<small>Voice to words, instantly</small></span>
      </a>

      <div className="side-label">Workspace</div>
      <nav className="tabs" role="tablist" aria-label="Sections">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            className="tab" role="tab" id={`tab-${t.id}`} aria-controls={`view-${t.id}`}
            aria-selected={view === t.id} tabIndex={view === t.id ? 0 : -1} title={t.title}
            onPointerEnter={t.id === "live" ? () => live.prewarm() : undefined}
            onClick={() => showView(t.id)} onKeyDown={(e) => onTabKey(e, i)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">{t.path}</svg>
            {t.short
              ? <span><span className="lbl-long">{t.long}</span><span className="lbl-short">{t.short}</span></span>
              : <span>{t.long}</span>}
          </button>
        ))}
      </nav>

      <div className="side-foot">
        <span id="provider-badge" className={`provider-badge ${badge.cls}`.trim()} role="status">{badge.text}</span>
        <div className="side-row">
          <button id="side-search" className="icon-btn side-search" type="button" aria-label="Search and commands" title="Search and commands" onClick={openPalette}>
            <Icon name="search" />
          </button>
          <button
            id="theme-toggle" className="icon-btn side-theme" type="button" title="Toggle dark mode"
            aria-label={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            onClick={() => setThemeMode(resolvedTheme === "dark" ? "light" : "dark")}
          >
            <Icon name={resolvedTheme === "dark" ? "sun" : "moon"} />
          </button>
        </div>
      </div>
    </aside>
  );
}

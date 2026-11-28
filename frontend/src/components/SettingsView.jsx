import { useCallback, useEffect, useState } from "react";
import { useApp } from "../AppContext.js";
import { api } from "../lib/api.js";
import { exportCsv } from "../lib/exportCsv.js";

const THEMES = [["light", "Light"], ["dark", "Dark"], ["system", "System"]];

function Switch({ id, checked, onChange, label }) {
  return (
    <label className="switch">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="switch-ui" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </label>
  );
}

export function SettingsView({ active }) {
  const {
    config, languages, language, setLanguage, live, prefs, setPref, themeMode, setThemeMode, toast, confirm, bump,
    version, setSelected, openDiagnostics, openShortcuts,
  } = useApp();
  const [stats, setStats] = useState(null);
  const [busy, setBusy] = useState(false);

  const loadStats = useCallback(() => {
    api("/api/transcriptions/stats").then(setStats).catch(() => { /* leave the default text */ });
  }, []);
  useEffect(() => { if (active) loadStats(); }, [active, version, loadStats]);

  const exportAll = async () => {
    setBusy(true);
    try { await exportCsv({ toast }); } catch (e) { toast(e.message, "error"); } finally { setBusy(false); }
  };

  const deleteEverything = async () => {
    const ok = await confirm({ title: "Delete all recordings?", message: "Every saved transcript will be permanently removed. This cannot be undone.", okLabel: "Delete all" });
    if (!ok) return;
    setBusy(true);
    try {
      let removed = 0;
      for (let guard = 0; guard < 500; guard++) {
        const data = await api("/api/transcriptions?page=1&page_size=100");
        if (!data.items.length) break;
        await api("/api/transcriptions/bulk-delete", { method: "POST", body: { ids: data.items.map((i) => i.id) } });
        removed += data.items.length;
      }
      setSelected(new Set());
      toast(`Deleted ${removed} recording${removed === 1 ? "" : "s"}.`, "success");
    } catch (e) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
      bump();
    }
  };

  const storage = stats
    ? stats.total
      ? `${stats.total.toLocaleString()} recording${stats.total === 1 ? "" : "s"} · ${stats.total_words.toLocaleString()} words saved on your own server.`
      : "No recordings yet. Everything you save stays on your own server."
    : "Your recordings are stored on your own server.";

  return (
    <section id="view-settings" className="view view-settings" role="tabpanel" aria-labelledby="tab-settings" hidden={!active}>
      <div className="page-banner">
        <div className="banner-copy">
          <p className="eyebrow">Preferences</p>
          <h1>Settings</h1>
          <p>Choose how recording behaves, how the app looks, and manage your data.</p>
        </div>
        <div className="banner-wave" aria-hidden="true">{Array.from({ length: 30 }, (_, i) => <i key={i} />)}</div>
      </div>

      <div className="settings-grid">
        <section className="set-card" aria-labelledby="set-rec-h">
          <header className="set-head"><h2 id="set-rec-h">Recording</h2><p>Defaults used every time you start.</p></header>
          <div className="set-row">
            <div><b><label htmlFor="set-language">Default language</label></b><p>The language your transcript is written in.</p></div>
            <select id="set-language" className="input input-compact" value={language} disabled={live.status === "recording" || live.status === "connecting"} onChange={(e) => setLanguage(e.target.value)}>
              {[...languages].map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </select>
          </div>
          <div className="set-row">
            <div><b>Instant words</b><p>Shows grey words while you speak, using your browser's own recognizer. Turn off if recording is unreliable.</p></div>
            <Switch
              id="preview-toggle" label="Instant words" checked={prefs.preview}
              onChange={(on) => {
                setPref("preview", on);
                toast(on ? "Instant words are on: you will see text while you speak." : "Instant words are off. Text will appear after each phrase.", "info", 3500);
              }}
            />
          </div>
          <div className="set-row">
            <div><b>Automatic summary</b><p>Create a summary, keywords and action items after each recording.</p></div>
            <Switch id="autosummary-toggle" label="Automatic summary" checked={prefs.autosummary} onChange={(on) => setPref("autosummary", on)} />
          </div>
          <div className="set-stack">
            <b><label htmlFor="hints-input">Custom words</label></b>
            <p>Names, products or terms to spell exactly. Separate with commas.</p>
            <textarea
              id="hints-input" className="input textarea-sm" rows={2} maxLength={600} placeholder="Ravina, Aerovana, Siemens"
              value={prefs.hints} onChange={(e) => setPref("hints", e.target.value)}
            />
          </div>
        </section>

        <section className="set-card" aria-labelledby="set-app-h">
          <header className="set-head"><h2 id="set-app-h">Appearance</h2><p>Make it comfortable for your eyes.</p></header>
          <div className="set-stack">
            <b id="theme-label">Theme</b>
            <div id="theme-seg" className="seg-control theme-seg" role="radiogroup" aria-labelledby="theme-label">
              {THEMES.map(([mode, label]) => (
                <button key={mode} type="button" className="chip" role="radio" aria-checked={themeMode === mode} aria-pressed={themeMode === mode} onClick={() => setThemeMode(mode)}>{label}</button>
              ))}
            </div>
          </div>
        </section>

        <section className="set-card" aria-labelledby="set-data-h">
          <header className="set-head"><h2 id="set-data-h">Data &amp; privacy</h2><p id="set-storage">{storage}</p></header>
          <div className="set-row">
            <div><b>Export everything</b><p>Download all transcripts as a spreadsheet (CSV).</p></div>
            <button id="set-export" className="btn btn-ghost btn-sm" type="button" disabled={busy || !stats?.total} onClick={exportAll}>Export CSV</button>
          </div>
          <div className="set-row set-danger">
            <div><b>Delete all recordings</b><p>Permanently removes every saved transcript. This cannot be undone.</p></div>
            <button id="set-delete-all" className="btn btn-danger btn-sm" type="button" disabled={busy || !stats?.total} onClick={deleteEverything}>Delete all</button>
          </div>
        </section>

        <section className="set-card" aria-labelledby="set-help-h">
          <header className="set-head"><h2 id="set-help-h">Help &amp; support</h2><p>Fix problems and learn the shortcuts.</p></header>
          <div className="set-row">
            <div><b>Quick check</b><p>Tests your microphone and the speech service step by step.</p></div>
            <button id="set-diag" className="btn btn-ghost btn-sm" type="button" onClick={openDiagnostics}>Run check</button>
          </div>
          <div className="set-row">
            <div><b>Keyboard shortcuts</b><p>Work faster without the mouse.</p></div>
            <button id="set-shortcuts" className="btn btn-ghost btn-sm" type="button" onClick={openShortcuts}>View</button>
          </div>
          <dl className="about">
            <div><dt>Speech engine</dt><dd id="about-engine">{config.provider.label}</dd></div>
            <div><dt>Recording limit</dt><dd id="about-limits">{live.limitText()}</dd></div>
            <div><dt>Version</dt><dd id="about-version">2.0</dd></div>
          </dl>
        </section>
      </div>
    </section>
  );
}

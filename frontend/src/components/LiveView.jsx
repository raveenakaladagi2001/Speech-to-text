import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useApp } from "../AppContext.js";
import { api } from "../lib/api.js";
import { copyText } from "../lib/clipboard.js";
import { countWords, defaultTitle, downloadText, fmtClock } from "../lib/format.js";
import { Icon, IconLabel } from "./Icon.jsx";
import { Menu } from "./Menu.jsx";
import { Rail } from "./Rail.jsx";
import { TranscriptBody, countHits, transcriptModel } from "./Transcript.jsx";
import { TtsButton } from "./TtsButton.jsx";

const STEPS = [
  { title: "Streaming audio. Words appear as a draft.", label: "Live capture" },
  { title: "Runs automatically when you stop, about 2 seconds.", label: "Accuracy pass" },
  { label: "Final transcript" },
];
const STEP_STATES = {
  idle: ["idle", "idle", "idle"],
  connecting: ["active", "idle", "idle"],
  recording: ["active", "idle", "idle"],
  finalizing: ["done", "active", "idle"],
  error: ["error", "idle", "idle"],
};

/** Animated level bars under the record button (and the glow on the button itself). */
function useLevelMeter(canvasRef, buttonRef, live, resolvedTheme) {
  const recording = live.status === "recording";
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== w * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
      const g = canvas.getContext("2d");
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const barW = 4;
      const gap = 3;
      const n = Math.floor(w / (barW + gap));
      const active = live.status === "recording";
      if (active) live.levels.push(Math.min(1, live.level * 6));
      buttonRef.current?.style.setProperty("--lvl", active ? Math.min(1, live.level * 9).toFixed(3) : "0");
      if (live.levels.length > n) live.levels.splice(0, live.levels.length - n);
      const grad = g.createLinearGradient(0, 0, w, 0);
      grad.addColorStop(0, "#1f3a6e");
      grad.addColorStop(0.55, "#b8923a");
      grad.addColorStop(1, "#e3c680");
      g.fillStyle = grad;
      // Idle baseline: faint dots across the full width, bars grow in from the right while recording.
      for (let i = 0; i < n; i++) {
        const v = live.levels[live.levels.length - n + i] ?? 0;
        const bh = Math.max(3, v * h);
        g.globalAlpha = v ? 0.35 + 0.65 * (i / n) : 0.25;
        g.beginPath();
        g.roundRect(i * (barW + gap), (h - bh) / 2, barW, bh, 2);
        g.fill();
      }
      g.globalAlpha = 1;
      if (active) raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [recording, live.epoch, resolvedTheme, live, canvasRef, buttonRef]);
}

export function LiveView({ active }) {
  const {
    config, languages, language, setLanguage, live, tts, toast, confirm, prefs, fileInputRef, resolvedTheme,
    openEditor, openDiagnostics, openShortcuts, showView,
  } = useApp();

  const transcriptRef = useRef(null);
  const recordBtnRef = useRef(null);
  const canvasRef = useRef(null);
  const findInputRef = useRef(null);
  const stick = useRef(true);
  const dragDepth = useRef(0);
  const [dropHint, setDropHint] = useState(false);

  /* ---- find in transcript */
  const [findOpen, setFindOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  const model = transcriptModel(live);
  const hits = findOpen ? countHits(model, term) : 0;
  const current = hits ? Math.min(findIndex, hits - 1) : 0;
  const openFind = useCallback(() => {
    setFindOpen(true);
    requestAnimationFrame(() => { findInputRef.current?.focus(); findInputRef.current?.select(); });
  }, []);
  const closeFind = useCallback(() => { setFindOpen(false); setTerm(""); setFindIndex(0); }, []);
  const stepFind = (d) => { if (hits) setFindIndex((current + d + hits) % hits); };
  useEffect(() => {
    if (!findOpen || !term.trim()) return;
    transcriptRef.current?.querySelector("mark.is-current")?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [findOpen, term, current]);

  /* ---- summary panel */
  const [tab, setTab] = useState("recent");
  const [insights, setInsights] = useState({ state: "empty", data: null, error: "" });
  const insightsRef = useRef(insights);
  insightsRef.current = insights;
  const generate = useCallback(async ({ force = false } = {}) => {
    const text = live.finalText;
    if (!text || (!force && insightsRef.current.state !== "empty") || insightsRef.current.state === "loading") return;
    setInsights({ state: "loading", data: null, error: "" });
    insightsRef.current = { state: "loading" };
    try {
      const data = await api("/api/summarize", { method: "POST", body: { text, language: live.language || language } });
      if (live.finalText !== text) return; // the transcript changed while we waited
      setInsights({ state: "result", data, error: "" });
    } catch (e) {
      if (live.finalText !== text) return;
      setInsights({ state: "error", data: null, error: e.message || "Could not generate a summary." });
    }
  }, [live, language]);
  const changeTab = (name) => {
    setTab(name);
    if (name === "summary" && live.finalText) generate();
  };

  // A new recording / upload / discard clears the summary and the find bar.
  useEffect(() => {
    setInsights({ state: "empty", data: null, error: "" });
    insightsRef.current = { state: "empty" };
    setTab("recent");
    closeFind();
  }, [live.epoch, closeFind]);

  // A finished transcript gets an automatic summary.
  useEffect(() => {
    if (!live.finalSeq) return;
    const t = live.finalText;
    if (!prefs.autosummary || countWords(t) < 8 || t.length < 30) return;
    setTab("summary");
    generate();
  }, [live.finalSeq]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- side effects of rendering */
  useLevelMeter(canvasRef, recordBtnRef, live, resolvedTheme);
  useEffect(() => {
    if (!live.flashSeq) return;
    const box = transcriptRef.current;
    box.classList.remove("final-flash");
    void box.offsetWidth; // restart the animation
    box.classList.add("final-flash");
  }, [live.flashSeq]);
  useLayoutEffect(() => {
    const box = transcriptRef.current;
    if (box && stick.current) box.scrollTop = box.scrollHeight;
  });

  /* ---- keyboard: Ctrl+F, P (pause), Space (record) */
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e) => {
      if (document.querySelector("dialog[open]")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") { e.preventDefault(); openFind(); return; }
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target.closest("input, textarea, select, button, a, summary, [contenteditable]")) return;
      if (e.key.toLowerCase() === "p" && live.status === "recording") { e.preventDefault(); live.togglePause(); return; }
      if (e.code !== "Space") return;
      e.preventDefault();
      live.toggleRecording();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, live, openFind]);

  /* ---- get ready ahead of the click: connection + speech session + audio engine, so Start only has to open the mic */
  useEffect(() => {
    if (!active) return undefined;
    if (live.isIdleLike) live.prewarm();
    const onVisible = () => { if (document.visibilityState === "visible" && live.isIdleLike) live.prewarm(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [active, language, prefs.hints, live.status, config.provider.ready, live]);

  /* ---- derived values */
  const status = live.status;
  const recording = status === "recording";
  const busy = status === "connecting" || status === "finalizing";
  const text = live.text;
  const hasText = !!text && live.isIdleLike;
  const elapsed = live.elapsed;
  const max = config.limits.max_session_seconds;
  const frac = Math.min(1, elapsed / max);
  const provider = config.provider;
  const polishing = live.polishing; // the transcript is on screen and its more accurate version is on the way
  const steps = status === "done"
    ? (polishing ? ["done", "active", "idle"] : live.finalText ? ["done", "done", "done"] : STEP_STATES.idle)
    : STEP_STATES[status] || STEP_STATES.idle;
  const draftLive = live.isActive && !!(live.committed || live.interim || live.previewTail());
  const draftFinal = status === "done" && !!live.finalText && !polishing;
  const words = countWords(text);

  const save = () => openEditor({
    title: live.title.trim() || defaultTitle(text), text, language: live.language || language,
    provider: provider.name, duration: live.duration,
    onSaved: () => { live.markSaved(); toast("Transcription saved.", "success"); live.reset(); },
  });
  const discard = async () => {
    if (await confirm({ title: "Discard transcript?", message: "This clears the current transcript without saving it.", okLabel: "Discard" })) live.reset();
  };
  const canReset = status !== "idle" || !!text;
  const resetAll = async () => {
    const ok = await confirm({
      title: "Reset transcription?",
      message: live.isActive ? "This stops the recording and clears everything so you can start again." : "This clears the current transcript so you can start again.",
      okLabel: "Reset",
    });
    if (ok) live.restart();
  };
  const download = (kind) => {
    if (!text) return;
    downloadText(live.title.trim() || defaultTitle(text) || "transcript", text, kind);
  };

  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");

  return (
    <section id="view-live" className="view view-live" role="tabpanel" aria-labelledby="tab-live" hidden={!active}>
      <h1 className="sr-only">Live transcription</h1>
      {!provider.ready && (
        <div id="provider-alert" className="alert alert-warning">
          <Icon name="alert" />
          <div><strong>Speech recognition is not available. </strong>{provider.message || ""}</div>
        </div>
      )}

      <div className="workspace">
        <section
          className="panel studio" aria-label="Transcript" data-live={status}
          onDragEnter={(e) => { if (hasFiles(e)) { dragDepth.current++; setDropHint(true); } }}
          onDragOver={(e) => { if (hasFiles(e)) e.preventDefault(); }}
          onDragLeave={() => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDropHint(false); }}
          onDrop={(e) => { e.preventDefault(); dragDepth.current = 0; setDropHint(false); live.transcribeFile(e.dataTransfer.files[0]); }}
        >
          <div className="studio-top">
            <header className="panel-head">
              <div className="panel-title">
                <label className="sr-only" htmlFor="title-input">Recording title</label>
                <input
                  id="title-input" className="title-input" type="text" maxLength={200} placeholder="Name this recording" autoComplete="off"
                  value={live.title} onChange={(e) => live.setTitle(e.target.value)}
                />
                <p className="muted small" id="transcript-meta">{words.toLocaleString()} words · {text.length.toLocaleString()} characters</p>
              </div>
              <div className="panel-tools">
                <span id="status-pill" className="status-pill" data-state={status} data-paused={String(live.paused && recording)}>
                  <span className="dot" /><span className="label">{live.statusLabel}</span>
                </span>
                {(draftLive || polishing || draftFinal) && (
                  <span id="draft-badge" className={draftLive || polishing ? "tag tag-blue is-draft" : "tag tag-green"}>
                    {polishing ? "Improving accuracy…" : draftLive ? "Live draft · refined when you stop" : "Final"}
                  </span>
                )}
                <label className="sr-only" htmlFor="language-select">Spoken language</label>
                <select id="language-select" className="input input-compact" value={language} disabled={recording || busy} onChange={(e) => setLanguage(e.target.value)}>
                  {[...languages].map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select>
                <Menu
                  id="options-menu" popClass="menu-pop menu-list menu-right"
                  summary={<Icon name="sliders" />}
                  summaryProps={{ id: "menu-btn", className: "icon-btn", "aria-label": "More options", title: "More options" }}
                >
                  {(close) => (
                    <>
                      <button className="menu-item" type="button" onClick={() => { close(); showView("settings"); }}>Recording settings</button>
                      <button className="menu-item" type="button" onClick={() => { close(); openShortcuts(); }}>Keyboard shortcuts</button>
                      <button className="menu-item" type="button" onClick={() => { close(); openDiagnostics(); }}>Run a quick check</button>
                    </>
                  )}
                </Menu>
              </div>
            </header>

            <div className="subbar">
              <div id="stepper" className="stepper" hidden={status === "idle"}>
                <ol id="steps" className="steps steps-inline" aria-label="Progress">
                  {STEPS.map((s, i) => (
                    <li key={s.label} className="step" data-state={steps[i]} title={s.title}>
                      <span className="step-dot">{i + 1}</span><b>{s.label}</b>
                      {i === 2 && <small id="step3-text">{language === "auto" ? "Written in the language you spoke, ready to save." : `Written in ${languages.get(language) || language}, ready to save.`}</small>}
                    </li>
                  ))}
                </ol>
              </div>
              <div className="action-row" role="toolbar" aria-label="Transcript actions">
                <button id="upload-btn" className="btn btn-ghost btn-sm" type="button" hidden={live.isActive} onClick={() => fileInputRef.current?.click()}>
                  <IconLabel name="upload" label="Upload audio" />
                </button>
                <input
                  id="file-input" ref={fileInputRef} type="file" accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.flac,.webm" hidden
                  onChange={(e) => { live.transcribeFile(e.target.files[0]); e.target.value = ""; }}
                />
                <span className="act-sep" aria-hidden="true" />
                <button id="search-toggle" className="btn btn-ghost btn-sm" type="button" aria-label="Find in transcript" title="Find (Ctrl+F)" onClick={() => (findOpen ? closeFind() : openFind())}>
                  <IconLabel name="search" label="Find" />
                </button>
                <button id="copy-btn" className="btn btn-ghost btn-sm" type="button" disabled={!hasText} onClick={() => copyText(text, toast)}>
                  <IconLabel name="copy" label="Copy" />
                </button>
                <TtsButton id="speak-btn" className="btn btn-ghost btn-sm" ttsKey="live" text={text} language={live.language || language} disabled={!hasText} />
                <Menu
                  id="download-menu"
                  summary={<IconLabel name="download" label="Download" />}
                  summaryProps={{ id: "download-btn", className: "btn btn-ghost btn-sm", role: "button", "aria-label": "Download transcript" }}
                >
                  {(close) => (
                    <>
                      <button className="menu-item" type="button" onClick={() => { download("txt"); close(); }}>Text file (.txt)</button>
                      <button className="menu-item" type="button" onClick={() => { download("md"); close(); }}>Markdown (.md)</button>
                    </>
                  )}
                </Menu>
                <span className="act-spacer" aria-hidden="true" />
                <button id="discard-btn" title="Discard transcript" className="btn btn-ghost btn-sm btn-danger-text" type="button" disabled={!hasText} onClick={discard}>
                  <IconLabel name="trash" label="Discard" />
                </button>
                <button id="save-btn" className="btn btn-primary btn-sm" type="button" disabled={!hasText} onClick={save}>
                  <IconLabel name="save" label="Save…" />
                </button>
              </div>
            </div>
          </div>

          <div id="find-bar" className="find-bar" hidden={!findOpen}>
            <label className="sr-only" htmlFor="find-input">Find in transcript</label>
            <input
              id="find-input" ref={findInputRef} className="input" type="search" placeholder="Find in transcript…" autoComplete="off"
              value={term} onChange={(e) => { setTerm(e.target.value); setFindIndex(0); }}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); }
                if (e.key === "Escape") { e.stopPropagation(); closeFind(); document.getElementById("search-toggle")?.focus(); }
              }}
            />
            <span id="find-count" className="muted small" aria-live="polite">{term.trim() ? (hits ? `${current + 1} / ${hits}` : "No matches") : ""}</span>
            <button id="find-prev" className="icon-btn sm" type="button" aria-label="Previous match" onClick={() => stepFind(-1)}><Icon name="left" /></button>
            <button id="find-next" className="icon-btn sm" type="button" aria-label="Next match" onClick={() => stepFind(1)}><Icon name="right" /></button>
            <button id="find-close" className="icon-btn sm" type="button" aria-label="Close search" onClick={closeFind}><Icon name="x" /></button>
          </div>

          <div
            id="transcript" ref={transcriptRef} className="transcript" aria-live="polite" aria-atomic="false" tabIndex={0}
            onScroll={(e) => { const b = e.currentTarget; stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40; }}
          >
            <TranscriptBody live={live} model={model} term={findOpen ? term : ""} current={current} />
          </div>
          <div id="drop-hint" className="drop-hint" hidden={!dropHint}>Drop an audio file to transcribe it</div>

          <div className="recorder" role="group" aria-label="Recording controls">
            <button
              id="pause-btn" className="rec-aux" type="button" aria-pressed={live.paused} hidden={!recording}
              aria-label={live.paused ? "Resume recording" : "Pause recording"} onClick={() => live.togglePause()}
            >
              <IconLabel name={live.paused ? "play" : "pause"} label={live.paused ? "Resume" : "Pause"} />
            </button>
            <button
              id="record-btn" ref={recordBtnRef} type="button"
              className={`rec-btn${recording ? " is-recording" : ""}${busy ? " is-busy" : ""}`}
              disabled={status === "finalizing"} aria-pressed={recording} aria-label={recording ? "Stop recording" : "Start recording"}
              onPointerEnter={() => live.prewarm()} onFocus={() => live.prewarm()} onClick={() => live.toggleRecording()}
            >
              <span className="record-icon" aria-hidden="true"><Icon name={busy ? "loader" : recording ? "stop" : "mic"} /></span>
              <span className="rec-label">{recording ? "Stop recording" : status === "connecting" ? "Connecting…" : status === "finalizing" ? "Processing…" : "Start recording"}</span>
            </button>
            <button id="reset-btn" className="rec-aux" type="button" hidden={!canReset} aria-label="Reset transcription" title="Reset: clear everything and start again" onClick={resetAll}>
              <IconLabel name="refresh" label="Reset" />
            </button>
            <span id="timer" className={`timer${recording ? " live" : ""}${frac > 0.85 ? " warn" : ""}`} aria-label="Elapsed time">{fmtClock(elapsed)}</span>
            <div className="meter-wrap" aria-hidden="true">
              <canvas id="level-meter" ref={canvasRef} className="level-meter" height="40" />
              <div className={`session-progress${frac > 0.85 ? " warn" : ""}`}><span id="session-progress-bar" style={{ width: `${frac * 100}%` }} /></div>
            </div>
          </div>

          <div className="dock-note">
            <span id="sess-engine">{provider.label}</span><span className="sep" aria-hidden="true">·</span><span id="session-limit-label">{live.limitDisplay()}</span>
            <span className="spacer" />
            <button id="diag-open" className="link-btn" type="button" onClick={openDiagnostics}>Trouble recording? Run a quick check</button>
          </div>
        </section>

        <Rail active={active} tab={tab} setTab={changeTab} insights={insights} onGenerate={generate} />
      </div>
    </section>
  );
}

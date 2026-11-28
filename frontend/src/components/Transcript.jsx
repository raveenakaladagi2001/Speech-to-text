import { useApp } from "../AppContext.js";
import { fmtClock, HERO_LANGS } from "../lib/format.js";
import { Icon } from "./Icon.jsx";

/** What the transcript box should show right now, as plain data (also used to count find matches). */
export function transcriptModel(live) {
  if (live.finalText) return { kind: "final", text: live.finalText, rows: [] };
  const tail = live.previewTail();
  if (!(live.committed || live.interim || tail)) return { kind: "empty", rows: [] };
  const recording = live.status === "recording";
  const rows = live.segments.map((s) => ({ ts: fmtClock(s.t), text: s.text }));
  if (!rows.length && live.committed) rows.push({ ts: "", text: live.committed });
  const pending = live.interim || tail;
  if (pending || recording) {
    rows.push({ ts: recording && live.startedAt ? fmtClock(live.elapsed) : "", text: pending, pending: true, caret: recording });
  }
  return { kind: "rows", rows };
}

const texts = (model) => (model.kind === "final" ? [model.text] : model.rows.map((r) => r.text));

function occurrences(text, term) {
  const hay = text.toLowerCase();
  const found = [];
  for (let i = hay.indexOf(term); i !== -1; i = hay.indexOf(term, i + term.length)) found.push([i, i + term.length]);
  return found;
}

export function countHits(model, term) {
  const t = term.trim().toLowerCase();
  if (!t) return 0;
  return texts(model).reduce((n, text) => n + occurrences(text, t).length, 0);
}

/** Text with every match of `term` wrapped in <mark>. `counter.i` numbers matches across the whole transcript. */
function Highlighted({ text, term, current, counter }) {
  if (!term) return text;
  const ranges = occurrences(text, term);
  if (!ranges.length) return text;
  const out = [];
  let last = 0;
  ranges.forEach(([s, e], k) => {
    out.push(text.slice(last, s));
    const index = counter.i++;
    out.push(<mark key={k} className={`find-hit${index === current ? " is-current" : ""}`}>{text.slice(s, e)}</mark>);
    last = e;
  });
  out.push(text.slice(last));
  return out;
}

export function TranscriptBody({ live, model, term, current }) {
  const counter = { i: 0 };
  const t = term.trim().toLowerCase();
  if (model.kind === "final") return <Highlighted text={model.text} term={t} current={current} counter={counter} />;
  if (model.kind === "empty") return <Placeholder live={live} />;
  return model.rows.map((r, i) => (
    <div key={i} className={`seg-row${r.pending ? " is-pending" : ""}`}>
      <span className="ts">{r.ts}</span>
      <span className="seg-text">
        <Highlighted text={r.text} term={t} current={current} counter={counter} />
        {r.caret && <span className="caret" />}
      </span>
    </div>
  ));
}

/** Empty-state content: an inviting start screen when idle, feedback while connecting / listening / transcribing. */
function Placeholder({ live }) {
  const { languages, language, setLanguage, fileInputRef } = useApp();
  if (live.status === "recording" || live.status === "connecting") {
    const connecting = live.status === "connecting";
    return (
      <div className="placeholder is-listening">
        <span className="eq" aria-hidden="true"><i /><i /><i /><i /><i /></span>
        <strong>{connecting ? "Getting ready…" : "Listening… start speaking"}</strong>
        <span>{connecting ? "Allow the microphone if your browser asks." : "Your words will appear here as you speak."}</span>
      </div>
    );
  }
  if (live.status === "finalizing") {
    return (
      <div className="placeholder">
        <span className="ph-icon"><Icon name="loader" className="spin" /></span>
        <strong>Transcribing…</strong>
        <span>This usually takes just a few seconds.</span>
      </div>
    );
  }
  return (
    <div className="placeholder hero">
      <button type="button" className="hero-mic" id="hero-record" aria-label="Start recording" onClick={() => live.toggleRecording()}>
        <Icon name="mic" />
      </button>
      <strong>Tap to start speaking</strong>
      <span>Choose your language, then speak naturally. Words appear instantly and are polished when you stop.</span>
      <div className="lang-picker" role="group" aria-label="Language">
        {HERO_LANGS.filter(([code]) => languages.has(code)).map(([code, label]) => (
          <button key={code} type="button" className="lang-chip" data-lang={code} aria-pressed={code === language} onClick={() => setLanguage(code)}>{label}</button>
        ))}
      </div>
      <button type="button" className="link-btn" onClick={() => fileInputRef.current?.click()}>or upload an audio file</button>
      <small className="hero-note">First time? Your browser will ask to use the microphone. Choose Allow.</small>
    </div>
  );
}

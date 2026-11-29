import { useEffect, useMemo, useState } from "react";
import { useApp } from "../AppContext.js";
import { api } from "../lib/api.js";
import { sumOf } from "../lib/chart.js";
import { fmtDuration } from "../lib/format.js";
import { Icon } from "./Icon.jsx";
import { Delta, LangBar, RecRow, SparkBars, useShortLang } from "./Shared.jsx";

const greeting = () => {
  const hour = new Date().getHours();
  return hour < 5 ? "Working late?" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
};

const WAVE = Array.from({ length: 28 });
const BLANK = " ";

export function HomeView({ active }) {
  const { version, startRecording, pickFile, openEditor, showView, config, live } = useApp();
  const shortLang = useShortLang();
  const [data, setData] = useState({ list: null, stats: null, error: false });
  const hello = useMemo(() => (active ? greeting() : "Welcome"), [active]);

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    Promise.all([api("/api/transcriptions?page_size=10&sort=newest"), api("/api/transcriptions/stats")])
      .then(([list, stats]) => { if (!cancelled) setData({ list, stats, error: false }); })
      .catch(() => { if (!cancelled) setData((d) => ({ ...d, error: true })); });
    return () => { cancelled = true; };
  }, [active, version]);

  const { list, stats } = data;
  const act = stats?.activity || [];
  const last7 = act.slice(-7);
  const prev7 = act.slice(-14, -7);
  const topLang = stats?.languages[0];
  const uploadLimit = config?.limits.max_upload_mb || 18;

  return (
    <section id="view-home" className="view view-home" role="tabpanel" aria-labelledby="tab-home" hidden={!active}>
      <div className="home-hero">
        <div className="hero-copy">
          <p className="eyebrow" id="greeting">{hello}</p>
          <h1>What would you like to transcribe?</h1>
          <p className="lede">Record live, upload audio or write a note. Speak in English, Hindi, Kannada or a mix of them, and get an accurate transcript with an AI summary.</p>
          <div className="hero-cta">
            <button id="hero-start" className="btn-hero" type="button" onPointerEnter={() => live.prewarm()} onClick={startRecording}><span className="hero-dot" />Start recording</button>
            <button id="hero-upload" className="btn-hero-ghost" type="button" onClick={pickFile}>Upload audio</button>
          </div>
          <ul className="hero-points" aria-label="Highlights">
            <li><span />Words appear while you speak</li>
            <li><span />English · हिन्दी · ಕನ್ನಡ · Hinglish</li>
            <li><span />Summary, keywords, action items</li>
          </ul>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="orb-glow" />
          <div className="orb"><Icon name="mic" /></div>
          <span className="bubble b1">Hello, team</span>
          <span className="bubble b2">नमस्ते</span>
          <span className="bubble b3">ನಮಸ್ಕಾರ</span>
          <span className="bubble b4">Kal meeting hai</span>
          <div className="art-wave">{WAVE.map((_, i) => <i key={i} />)}</div>
        </div>
      </div>

      <div className="action-cards">
        <button id="home-record" className="action-card is-primary" type="button" onPointerEnter={() => live.prewarm()} onClick={startRecording}>
          <span className="ac-icon"><Icon name="mic" /></span>
          <span className="ac-text"><b>Record live</b><small>Speak and watch the words appear</small></span>
          <span className="ac-arrow"><Icon name="right" /></span>
        </button>
        <button id="home-upload" className="action-card" type="button" onClick={pickFile}>
          <span className="ac-icon"><Icon name="upload" /></span>
          <span className="ac-text"><b>Upload audio</b><small>WAV, MP3, M4A, OGG, FLAC · up to {uploadLimit} MB</small></span>
          <span className="ac-arrow"><Icon name="right" /></span>
        </button>
        <button id="home-note" className="action-card" type="button" onClick={() => openEditor({})}>
          <span className="ac-icon"><Icon name="edit" /></span>
          <span className="ac-text"><b>New note</b><small>Type or paste a transcript</small></span>
          <span className="ac-arrow"><Icon name="right" /></span>
        </button>
      </div>

      <div className="home-stats" aria-label="Your activity">
        <article className="mini-stat" data-tone="blue">
          <div className="ms-top">
            <span className="ms-ico"><Icon name="file" /></span><span className="ms-label">Recordings this week</span>
            {stats && <Delta current={sumOf(last7, "count")} previous={sumOf(prev7, "count")} hideNew />}
          </div>
          <strong>{stats ? sumOf(last7, "count").toLocaleString() : "–"}</strong>
          <small>{stats ? `${stats.total.toLocaleString()} saved in total` : BLANK}</small>
          <SparkBars values={act.map((d) => d.count)} />
        </article>
        <article className="mini-stat" data-tone="violet">
          <div className="ms-top">
            <span className="ms-ico"><Icon name="text" /></span><span className="ms-label">Words transcribed</span>
            {stats && <Delta current={sumOf(last7, "words")} previous={sumOf(prev7, "words")} hideNew />}
          </div>
          <strong>{stats ? stats.total_words.toLocaleString() : "–"}</strong>
          <small>{stats ? (stats.total ? `≈ ${Math.round(stats.total_words / stats.total).toLocaleString()} per recording` : "Nothing yet") : BLANK}</small>
          <SparkBars values={act.map((d) => d.words || 0)} />
        </article>
        <article className="mini-stat" data-tone="teal">
          <div className="ms-top">
            <span className="ms-ico"><Icon name="clock" /></span><span className="ms-label">Audio recorded</span>
            {stats && <Delta current={sumOf(last7, "seconds")} previous={sumOf(prev7, "seconds")} hideNew />}
          </div>
          <strong>{stats ? fmtDuration(stats.total_duration_seconds) : "–"}</strong>
          <small>{stats ? (stats.total ? `≈ ${fmtDuration(stats.total_duration_seconds / stats.total)} per recording` : "Nothing yet") : BLANK}</small>
          <SparkBars values={act.map((d) => d.seconds || 0)} />
        </article>
        <article className="mini-stat" data-tone="amber">
          <div className="ms-top"><span className="ms-ico"><Icon name="globe" /></span><span className="ms-label">Languages used</span></div>
          <strong>{stats ? String(stats.languages.length) : "–"}</strong>
          <small>{stats ? (topLang ? `Most used: ${shortLang(topLang.language)}` : "Nothing yet") : BLANK}</small>
          {stats && <LangBar className="ms-langs" id="home-langs" languages={stats.languages} total={stats.total} limit={5} />}
        </article>
      </div>

      <section className="home-section" aria-labelledby="home-recent-title">
        <header className="section-head">
          <h2 id="home-recent-title">Recent recordings</h2>
          <button id="home-all" className="link-btn" type="button" onClick={() => showView("history")}>View all</button>
        </header>
        <div className="rec-list-wrap">
          <div className="rec-list-head" aria-hidden="true"><span>Title</span><span>Language</span><span>Words</span><span>Duration</span><span>Created</span></div>
          <ul id="home-grid" className="rec-list">
            {data.error && !list ? (
              <li className="rec-empty">Could not load your recordings. Check that the backend is running.</li>
            ) : list && !list.items.length ? (
              <li className="rec-empty"><strong>No recordings yet</strong>Record your first transcript or upload an audio file, and it will show up here.</li>
            ) : (
              list?.items.map((item) => <RecRow key={item.id} item={item} />)
            )}
          </ul>
        </div>
      </section>

      <section className="home-section" aria-labelledby="home-tips-title">
        <header className="section-head"><h2 id="home-tips-title">Get more out of it</h2></header>
        <div className="tips-grid">
          <article className="tip-card"><span className="tip-ico"><Icon name="globe" /></span><h3>Speak any mix</h3><p>English, Hindi, Kannada and Hinglish. The language you pick decides how the final transcript is written.</p></article>
          <article className="tip-card"><span className="tip-ico"><Icon name="check" /></span><h3>Teach it your words</h3><p>Add names, products and terms under Settings, then Custom words, and they are spelled exactly.</p></article>
          <article className="tip-card"><span className="tip-ico"><Icon name="file" /></span><h3>Summaries on autopilot</h3><p>Every finished transcript gets a short summary, keywords and action items you can copy in one click.</p></article>
        </div>
      </section>
    </section>
  );
}

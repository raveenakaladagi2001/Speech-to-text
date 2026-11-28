import { useEffect, useState } from "react";
import { useApp } from "../AppContext.js";
import { api } from "../lib/api.js";
import { copyText } from "../lib/clipboard.js";
import { fmtAgo } from "../lib/format.js";
import { Icon } from "./Icon.jsx";

export function insightsText(d) {
  if (!d) return "";
  return [
    d.summary,
    d.keywords.length ? `Keywords: ${d.keywords.join(", ")}` : "",
    d.action_items.length ? `Action items:\n${d.action_items.map((a) => `- ${a}`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

/** Right-hand card on the Live view: Summary (keywords, action items) and Recent transcriptions. */
export function Rail({ active, tab, setTab, insights, onGenerate }) {
  const { version, showView, openViewer, langLabel, toast } = useApp();
  const [recent, setRecent] = useState({ items: null, error: false });

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    api("/api/transcriptions?page_size=14&sort=newest")
      .then((data) => { if (!cancelled) setRecent({ items: data.items, error: false }); })
      .catch(() => { if (!cancelled) setRecent({ items: null, error: true }); });
    return () => { cancelled = true; };
  }, [active, version]);

  const d = insights.data;
  return (
    <aside className="rail" aria-label="Summary and recent transcriptions">
      <section className="card rail-card">
        <div className="rail-tabs" role="tablist" aria-label="Side panel">
          <button id="rtab-summary" className="rtab" role="tab" aria-selected={tab === "summary"} aria-controls="rpanel-summary" type="button" onClick={() => setTab("summary")}>Summary</button>
          <button id="rtab-recent" className="rtab" role="tab" aria-selected={tab === "recent"} aria-controls="rpanel-recent" type="button" onClick={() => setTab("recent")}>Recent</button>
        </div>

        <div id="rpanel-summary" className="rpanel" role="tabpanel" aria-labelledby="rtab-summary" hidden={tab !== "summary"}>
          <div id="insights-empty" className="insights-empty" hidden={insights.state !== "empty"}>
            <span className="ph-icon" aria-hidden="true"><Icon name="file" /></span>
            <strong>Your summary appears here</strong>
            <span>Once a transcript is ready you get a short summary, keywords and action items, automatically.</span>
          </div>
          <div id="insights-loading" className="insights-loading" role="status" hidden={insights.state !== "loading"}>
            <span className="sk-line" /><span className="sk-line" /><span className="sk-line short" />
            <small className="muted">Summarising…</small>
          </div>
          <div id="insights-error" className="insights-error" hidden={insights.state !== "error"}>
            <p id="insights-error-text">{insights.error}</p>
            <button id="insights-retry" className="btn btn-ghost btn-sm" type="button" onClick={() => onGenerate({ force: true })}>Try again</button>
          </div>
          <div id="insights-result" hidden={insights.state !== "result"}>
            {d && (
              <>
                <h3 className="card-title">Summary</h3>
                <p id="insight-summary" className="insight-summary">{d.summary || "No summary available."}</p>
                {d.keywords.length > 0 && (
                  <div id="insight-kw-block">
                    <h3 className="card-title">Keywords</h3>
                    <div id="insight-keywords" className="chips-wrap">{d.keywords.map((k, i) => <span key={i} className="kw">{k}</span>)}</div>
                  </div>
                )}
                {d.action_items.length > 0 && (
                  <div id="insight-actions-block">
                    <h3 className="card-title">Action items</h3>
                    <ul id="insight-actions" className="action-list">
                      {d.action_items.map((a, i) => <li key={i}><span className="check" /><span>{a}</span></li>)}
                    </ul>
                  </div>
                )}
              </>
            )}
            <div className="insight-foot">
              <button id="insights-copy" className="btn btn-ghost btn-sm" type="button" onClick={() => copyText(insightsText(d), toast)}>Copy summary</button>
              <button id="insights-regen" className="btn btn-ghost btn-sm" type="button" onClick={() => onGenerate({ force: true })}>Regenerate</button>
            </div>
          </div>
        </div>

        <div id="rpanel-recent" className="rpanel rail-recent" role="tabpanel" aria-labelledby="rtab-recent" hidden={tab !== "recent"}>
          <header className="card-head">
            <h3 className="card-title" id="recent-title">Recent</h3>
            <button id="recent-all" className="link-btn" type="button" onClick={() => showView("history")}>View all</button>
          </header>
          <ul id="recent-list" className="recent-list">
            {recent.error ? (
              <li className="recent-empty">Could not load recent items.</li>
            ) : recent.items && !recent.items.length ? (
              <li className="recent-empty">Saved transcriptions will appear here.</li>
            ) : (
              recent.items?.map((item) => (
                <li key={item.id}>
                  <button type="button" className="recent-item" onClick={() => openViewer(item)}>
                    <span className="r-title" title={item.title}>{item.title}</span>
                    <span className="r-meta"><span className="badge" data-lang={item.language}>{langLabel(item.language)}</span>· {fmtAgo(item.created_at)}</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      </section>
    </aside>
  );
}

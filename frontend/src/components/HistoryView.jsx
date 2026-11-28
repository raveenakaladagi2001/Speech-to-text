import { useEffect, useRef, useState } from "react";
import { useApp } from "../AppContext.js";
import { api } from "../lib/api.js";
import { sumOf } from "../lib/chart.js";
import { exportCsv } from "../lib/exportCsv.js";
import { debounce, fmtAgo, fmtDate, fmtDuration, LANG_ORDER, SHORT_LANG } from "../lib/format.js";
import { store } from "../lib/store.js";
import { Icon, IconLabel } from "./Icon.jsx";
import { Delta, LangBadge, LangBar, RecCard, RowActions, SparkLine, useShortLang } from "./Shared.jsx";

const PAGE_SIZES = ["10", "25", "50"];

function Stats({ stats }) {
  const shortLang = useShortLang();
  const { langLabel } = useApp();
  const s = stats;
  const act = s?.activity || [];
  const last7 = act.slice(-7);
  const prev7 = act.slice(-14, -7);
  const top = s?.languages[0];
  const avg = (n, d) => (d ? Math.round(n / d) : 0);
  const max = Math.max(1, ...act.map((d) => d.count));
  const todayKey = new Date().toISOString().slice(0, 10);
  const blank = " ";

  return (
    <>
      <div className="stats-grid" id="stats-grid">
        <article className="stat-card" data-tone="blue">
          <div className="stat-top"><span className="stat-ico"><Icon name="file" /></span><span className="stat-label">Transcriptions</span>{s && <Delta current={sumOf(last7, "count")} previous={sumOf(prev7, "count")} />}</div>
          <strong className="stat-value" id="stat-total">{s ? s.total.toLocaleString() : "–"}</strong>
          <span className="stat-sub">{s ? (s.total ? `${sumOf(last7, "count")} in the last 7 days` : "Nothing saved yet") : blank}</span>
          {s && <SparkLine values={act.map((d) => d.count)} />}
        </article>
        <article className="stat-card" data-tone="violet">
          <div className="stat-top"><span className="stat-ico"><Icon name="text" /></span><span className="stat-label">Words transcribed</span>{s && <Delta current={sumOf(last7, "words")} previous={sumOf(prev7, "words")} />}</div>
          <strong className="stat-value" id="stat-words">{s ? s.total_words.toLocaleString() : "–"}</strong>
          <span className="stat-sub">{s ? (s.total ? `≈ ${avg(s.total_words, s.total).toLocaleString()} words each` : "–") : blank}</span>
          {s && <SparkLine values={act.map((d) => d.words || 0)} />}
        </article>
        <article className="stat-card" data-tone="teal">
          <div className="stat-top"><span className="stat-ico"><Icon name="clock" /></span><span className="stat-label">Audio recorded</span>{s && <Delta current={sumOf(last7, "seconds")} previous={sumOf(prev7, "seconds")} />}</div>
          <strong className="stat-value" id="stat-duration">{s ? fmtDuration(s.total_duration_seconds) : "–"}</strong>
          <span className="stat-sub">{s ? (s.total ? `≈ ${fmtDuration(avg(s.total_duration_seconds, s.total))} per recording` : "–") : blank}</span>
          {s && <SparkLine values={act.map((d) => d.seconds || 0)} />}
        </article>
        <article className="stat-card" data-tone="amber">
          <div className="stat-top"><span className="stat-ico"><Icon name="globe" /></span><span className="stat-label">Top language</span></div>
          <strong className="stat-value" id="stat-language">{top ? shortLang(top.language) : "–"}</strong>
          <span className="stat-sub">{top ? `${Math.round((top.count / s.total) * 100)}% of transcriptions` : s ? "–" : blank}</span>
          {s && <LangBar className="mini-bar" id="lang-mini" languages={s.languages} total={s.total} limit={4} />}
        </article>
      </div>

      <div className="insights-grid">
        <section className="card insight" aria-labelledby="activity-title">
          <header className="insight-head"><h2 id="activity-title">Activity</h2><span className="muted small">Transcriptions per day · last 14 days</span></header>
          <div id="activity-chart" className="activity-chart" role="img" aria-label={`Transcriptions per day, last 14 days: ${act.map((d) => d.count).join(", ")}`}>
            {act.map((d) => {
              const dt = new Date(`${d.date}T00:00:00Z`);
              const tip = `${dt.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })}: ${d.count} transcription${d.count === 1 ? "" : "s"}`;
              return (
                <div key={d.date} className={`bar-col${d.date === todayKey ? " today" : ""}`} title={tip}>
                  <div className="bar-track"><div className={`bar${d.count ? " has" : ""}`} style={{ height: d.count ? `${Math.max(8, (d.count / max) * 100)}%` : undefined }} /></div>
                  <span className="bar-label">{dt.getUTCDate()}</span>
                </div>
              );
            })}
          </div>
        </section>
        <section className="card insight" aria-labelledby="lang-title">
          <header className="insight-head"><h2 id="lang-title">Languages</h2><span className="muted small" id="lang-total">{s?.total ? `${s.total} total` : ""}</span></header>
          <div id="lang-rows" className="lang-rows">
            {s && !s.total ? <p className="insight-empty">No data yet</p> : s?.languages.map((l) => (
              <div key={l.language} className="lang-row" data-lang={l.language} title={`${langLabel(l.language)}: ${l.count}`}>
                <span className="lg">{shortLang(l.language)}</span>
                <div className="track"><b style={{ width: `${(l.count / s.total) * 100}%` }} /></div>
                <span className="count">{l.count} · {Math.round((l.count / s.total) * 100)}%</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}

export function HistoryView({ active }) {
  const { version, languages, toast, openEditor, openViewer, deleteItems, selected, setSelected, langLabel } = useApp();
  const shortLang = useShortLang();

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => (PAGE_SIZES.includes(store.get("pageSize")) ? Number(store.get("pageSize")) : 10));
  const [q, setQ] = useState("");
  const [searchText, setSearchText] = useState("");
  const [language, setLanguage] = useState("");
  const [sort, setSort] = useState("newest");
  const [layout, setLayout] = useState(() => (store.get("historyView") === "grid" ? "grid" : "list"));
  const [compact, setCompact] = useState(() => store.get("density") === "compact");
  const [reload, setReload] = useState(0);

  const [data, setData] = useState({ items: [], total: 0, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [stats, setStats] = useState(null);
  const [exporting, setExporting] = useState(false);
  const selectAllRef = useRef(null);
  const searchRef = useRef(null);

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    const params = new URLSearchParams({ page, page_size: pageSize, sort });
    if (q) params.set("q", q);
    if (language) params.set("language", language);
    setLoading(true);
    api(`/api/transcriptions?${params}`)
      .then((res) => {
        if (cancelled) return;
        if (res.page > res.pages) { setPage(res.pages); return; } // a delete emptied the last page
        setData({ items: res.items, total: res.total, pages: res.pages });
        setError("");
        setLoading(false);
      })
      .catch((e) => { if (!cancelled) { setError(e.message); setData({ items: [], total: 0, pages: 1 }); setLoading(false); } });
    return () => { cancelled = true; };
  }, [active, page, pageSize, q, language, sort, version, reload]);

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    api("/api/transcriptions/stats").then((s) => { if (!cancelled) setStats(s); }).catch(() => { /* stats are non-critical */ });
    return () => { cancelled = true; };
  }, [active, version, reload]);

  const { items, total, pages } = data;
  const onPage = items.filter((i) => selected.has(i.id)).length;
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = onPage > 0 && onPage < items.length;
  }, [onPage, items.length]);

  const runSearch = useRef(debounce((value) => { setQ(value.trim()); setPage(1); }, 300)).current;
  const onSearch = (value) => { setSearchText(value); runSearch(value); };
  const clearSearch = () => { setSearchText(""); runSearch(""); };
  const clearFilters = () => { runSearch.cancel(); setSearchText(""); setQ(""); setLanguage(""); setPage(1); };
  const toggleOne = (id, on) => setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const toggleAllOnPage = (on) => setSelected((s) => { const n = new Set(s); items.forEach((i) => (on ? n.add(i.id) : n.delete(i.id))); return n; });
  const chooseLayout = (mode) => { setLayout(mode); store.set("historyView", mode); };
  const toggleCompact = () => { store.set("density", compact ? "comfortable" : "compact"); setCompact(!compact); };
  const filtered = !!(q || language);
  const isGrid = layout === "grid";
  const start = total ? (page - 1) * pageSize + 1 : 0;

  const doExport = async () => {
    setExporting(true);
    try { await exportCsv({ filters: { q, language, sort }, toast }); } catch (e) { toast(e.message, "error"); } finally { setExporting(false); }
  };

  const empty = !loading && !items.length
    ? error ? { icon: "alert", title: "Could not load history", text: error, action: ["Try again", () => setReload((n) => n + 1)] }
    : filtered ? { icon: "search", title: "No matching transcriptions", text: "Try a different search or clear the filters.", action: ["Clear filters", clearFilters] }
    : { icon: "file", title: "No transcriptions yet", text: "Record something on the Live tab, or add one manually.", action: ["New transcription", () => openEditor({})] }
    : null;

  return (
    <section id="view-history" className="view" role="tabpanel" aria-labelledby="tab-history" hidden={!active}>
      <div className="page-banner">
        <div className="banner-copy">
          <p className="eyebrow">Your library</p>
          <h1>Transcription history</h1>
          <p>Search, review, edit and export everything you have saved.</p>
        </div>
        <div className="page-actions">
          <button id="export-btn" className="btn btn-ghost" type="button" disabled={exporting} onClick={doExport}><IconLabel name="download" label="Export CSV" /></button>
          <button id="new-btn" className="btn btn-primary" type="button" onClick={() => openEditor({})}><IconLabel name="plus" label="New transcription" /></button>
        </div>
        <div className="banner-wave" aria-hidden="true">{Array.from({ length: 30 }, (_, i) => <i key={i} />)}</div>
      </div>

      <Stats stats={stats} />

      <div className={`card table-card${isGrid ? " is-grid" : ""}${compact ? " is-compact" : ""}`}>
        <div className="toolbar">
          <div className="search">
            <span className="search-icon" aria-hidden="true"><Icon name="search" /></span>
            <label className="sr-only" htmlFor="search-input">Search transcriptions</label>
            <input
              id="search-input" ref={searchRef} className="input" type="search" placeholder="Search title or text…" maxLength={200} autoComplete="off"
              value={searchText} onChange={(e) => onSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape" && searchText) clearSearch(); }}
            />
            <button id="search-clear" className="icon-btn sm search-clear" type="button" aria-label="Clear search" hidden={!searchText} onClick={() => { clearSearch(); searchRef.current?.focus(); }}>
              <Icon name="x" />
            </button>
          </div>
          <div id="filter-chips" className="seg-control" role="group" aria-label="Filter by language">
            {[["", "All"], ...LANG_ORDER.filter((c) => languages.has(c)).map((c) => [c, SHORT_LANG[c] || langLabel(c)])].map(([code, label]) => (
              <button key={code || "all"} type="button" className="chip" data-lang={code} aria-pressed={language === code} onClick={() => { setLanguage(code); setPage(1); }}>{label}</button>
            ))}
          </div>
          <span className="spacer" />
          <label className="sort-label small muted" htmlFor="sort-select">Sort by</label>
          <select id="sort-select" className="input input-compact" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="title">Title A–Z</option>
            <option value="longest">Longest recording</option>
          </select>
          <div className="view-toggle" role="group" aria-label="Layout">
            <button id="view-list" className="icon-btn" type="button" aria-label="List view" aria-pressed={!isGrid} title="List view" onClick={() => chooseLayout("list")}><Icon name="list" /></button>
            <button id="view-grid" className="icon-btn" type="button" aria-label="Card view" aria-pressed={isGrid} title="Card view" onClick={() => chooseLayout("grid")}><Icon name="grid" /></button>
          </div>
          <button id="density-btn" className="icon-btn" type="button" aria-label="Toggle compact rows" aria-pressed={compact} title="Compact rows" onClick={toggleCompact}><Icon name="rows" /></button>
          <button id="refresh-btn" className="icon-btn" type="button" aria-label="Refresh" title="Refresh" onClick={() => setReload((n) => n + 1)}><Icon name="refresh" /></button>
        </div>

        <div id="bulk-bar" className="bulk-bar" role="region" aria-label="Bulk actions" hidden={selected.size === 0}>
          <span id="bulk-count">{selected.size} selected</span>
          <button id="bulk-clear" className="btn btn-ghost btn-sm" type="button" onClick={() => setSelected(new Set())}>Clear selection</button>
          <button id="bulk-delete" className="btn btn-danger btn-sm" type="button" onClick={() => deleteItems([...selected], "")}>Delete selected</button>
        </div>

        <div className="table-wrap" hidden={isGrid}>
          <table className="table" aria-describedby="page-info">
            <thead>
              <tr>
                <th className="col-check">
                  <input
                    id="select-all" ref={selectAllRef} type="checkbox" aria-label="Select all on this page"
                    checked={items.length > 0 && onPage === items.length} onChange={(e) => toggleAllOnPage(e.target.checked)}
                  />
                </th>
                <th>Title</th><th>Language</th><th>Source</th><th className="num">Duration</th><th className="num">Words</th><th>Created</th>
                <th className="col-actions"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody id="history-body">
              {loading && !items.length
                ? Array.from({ length: 4 }, (_, i) => <tr key={i}><td colSpan={8}><span className="skeleton" /></td></tr>)
                : items.map((item) => (
                  <tr key={item.id} className={selected.has(item.id) ? "is-selected" : ""} data-lang={item.language}>
                    <td className="col-check"><input type="checkbox" checked={selected.has(item.id)} aria-label={`Select ${item.title}`} onChange={(e) => toggleOne(item.id, e.target.checked)} /></td>
                    <td className="cell-title">
                      <button type="button" className="title-link" title={item.title} onClick={() => openViewer(item)}>{item.title}</button>
                      <p className="snippet">{item.text.slice(0, 140)}</p>
                    </td>
                    <td data-label="Language"><LangBadge code={item.language} /></td>
                    <td data-label="Source"><span className="chip-src">{item.provider}</span></td>
                    <td className="num" data-label="Duration">{item.duration_seconds ? fmtDuration(item.duration_seconds) : "–"}</td>
                    <td className="num" data-label="Words">{item.word_count.toLocaleString()}</td>
                    <td className="cell-date" data-label="Created" title={fmtDate(item.created_at)}>{fmtAgo(item.created_at)}</td>
                    <td className="col-actions"><div className="row-actions"><RowActions item={item} /></div></td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>

        <div id="history-grid" className="rec-grid history-grid" hidden={!isGrid || !items.length}>
          {isGrid && items.map((item) => <RecCard key={item.id} item={item} selected={selected.has(item.id)} onToggle={toggleOne} />)}
        </div>

        <div id="history-empty" className="empty-state" hidden={!empty}>
          {empty && (
            <>
              <div className="empty-icon"><Icon name={empty.icon} /></div>
              <h3>{empty.title}</h3>
              <p>{empty.text}</p>
              <button type="button" className="btn btn-primary" onClick={empty.action[1]}>{empty.action[0]}</button>
            </>
          )}
        </div>

        <div className="pagination">
          <p id="page-info" className="muted small">{total ? `Showing ${start}–${start + items.length - 1} of ${total.toLocaleString()}` : loading ? "–" : "No results"}</p>
          <div className="pagination-controls">
            <label className="small muted" htmlFor="page-size">Rows per page</label>
            <select id="page-size" className="input input-compact input-sm" value={pageSize} onChange={(e) => { store.set("pageSize", e.target.value); setPageSize(Number(e.target.value)); setPage(1); }}>
              {PAGE_SIZES.map((n) => <option key={n}>{n}</option>)}
            </select>
            <button id="prev-page" className="icon-btn" type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><Icon name="left" /></button>
            <span id="page-indicator" className="small">{page} / {pages}</span>
            <button id="next-page" className="icon-btn" type="button" aria-label="Next page" disabled={page >= pages} onClick={() => setPage(page + 1)}><Icon name="right" /></button>
          </div>
        </div>
      </div>
    </section>
  );
}

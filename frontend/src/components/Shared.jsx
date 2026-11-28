import { useApp } from "../AppContext.js";
import { barRects, deltaInfo, sparkPath, waveBars } from "../lib/chart.js";
import { fmtAgo, fmtDuration, SHORT_LANG } from "../lib/format.js";
import { Icon } from "./Icon.jsx";

export function Delta({ current, previous, hideNew }) {
  const d = deltaInfo(current, previous);
  if (!d || (hideNew && d.text === "New")) return null;
  return <span className={`delta ${d.cls}`} title="Last 7 days compared with the 7 days before">{d.text}</span>;
}

export function SparkBars({ values }) {
  return (
    <svg className="spark" viewBox="0 0 160 44" preserveAspectRatio="none" aria-hidden="true">
      {barRects(values).map((r, i) => (
        <rect key={i} className={`mini-bar-r${r.on ? " on" : ""}`} x={r.x} y={r.y} width={r.width} height={r.height} rx="1.5" />
      ))}
    </svg>
  );
}

export function SparkLine({ values }) {
  const { line, area } = sparkPath(values);
  return (
    <svg className="spark" viewBox="0 0 160 44" preserveAspectRatio="none" aria-hidden="true">
      <path className="spark-area" d={area} />
      <path className="spark-line" d={line} />
    </svg>
  );
}

/** Stacked language bar (Home and History stat cards). */
export function LangBar({ languages, total, limit, id, className }) {
  const { langLabel } = useApp();
  return (
    <div className={className} id={id} aria-hidden="true">
      {languages.slice(0, limit).map((l) => (
        <span key={l.language} data-lang={l.language} style={{ width: `${(l.count / total) * 100}%` }} title={`${langLabel(l.language)}: ${l.count}`} />
      ))}
    </div>
  );
}

export function LangBadge({ code }) {
  const { langLabel } = useApp();
  return <span className="badge" data-lang={code}>{langLabel(code)}</span>;
}

export const useShortLang = () => {
  const { langLabel } = useApp();
  return (code) => SHORT_LANG[code] || langLabel(code);
};

/** Compact list row used on Home (title + snippet, language, words, duration, age). */
export function RecRow({ item }) {
  const { openViewer } = useApp();
  const shortLang = useShortLang();
  return (
    <li className="rec-row" data-lang={item.language}>
      <button type="button" className="rec-row-btn" aria-label={`Open ${item.title}`} onClick={() => openViewer(item)}>
        <span className="rr-main">
          <span className="rr-title" title={item.title}>{item.title}</span>
          <span className="rr-snippet">{item.text.replace(/\s+/g, " ").slice(0, 120)}</span>
        </span>
        <span className="rr-lang"><i />{shortLang(item.language)}</span>
        <span className="rr-num">{item.word_count.toLocaleString()}</span>
        <span className="rr-num">{item.duration_seconds ? fmtDuration(item.duration_seconds) : "Note"}</span>
        <span className="rr-ago">{fmtAgo(item.created_at)}</span>
      </button>
    </li>
  );
}

/** View / Edit / Delete icon buttons for a history row or card. */
export function RowActions({ item }) {
  const { openViewer, editItem, deleteItems } = useApp();
  const actions = [
    ["eye", "View", "", () => openViewer(item)],
    ["edit", "Edit", "", () => editItem(item)],
    ["trash", "Delete", " danger", () => deleteItems([item.id], item.title)],
  ];
  return (
    <>
      {actions.map(([icon, label, cls, fn]) => (
        <button key={label} type="button" className={`icon-btn sm${cls}`} aria-label={`${label} ${item.title}`} title={label} onClick={fn}>
          <Icon name={icon} />
        </button>
      ))}
    </>
  );
}

/** Card used by the History grid layout. */
export function RecCard({ item, selected, onToggle }) {
  const { openViewer } = useApp();
  const shortLang = useShortLang();
  return (
    <div className={`rec-card${selected ? " is-selected" : ""}`} data-lang={item.language}>
      <button type="button" className="rec-open" aria-label={`Open ${item.title}`} onClick={() => openViewer(item)} />
      <div className="rec-body">
        <div className="rec-top">
          <span className="rec-lang">{shortLang(item.language)}</span>
          <span className="rec-dur">{item.duration_seconds ? fmtDuration(item.duration_seconds) : "Note"}</span>
        </div>
        <span className="rec-title" title={item.title}>{item.title}</span>
        <p className="rec-snippet">{item.text.slice(0, 200)}</p>
        <div className="rec-cover">
          <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
            {waveBars(item.id).map((b, i) => <rect key={i} x={b.x} y={b.y} width="2" height={b.height} rx="1" />)}
          </svg>
        </div>
        <span className="rec-meta">{item.word_count.toLocaleString()} words · {fmtAgo(item.created_at)}</span>
      </div>
      <input type="checkbox" className="grid-check" checked={selected} aria-label={`Select ${item.title}`} onChange={(e) => onToggle(item.id, e.target.checked)} />
      <div className="rec-actions"><RowActions item={item} /></div>
    </div>
  );
}

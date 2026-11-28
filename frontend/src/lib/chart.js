/** Geometry for the small charts on Home and History. Returns SVG element props, rendered by components. */
export function barRects(values) {
  const max = Math.max(...values, 1);
  const n = values.length;
  const w = 160 / n;
  return values.map((v, i) => {
    const h = v ? Math.max(4, (v / max) * 36) : 2;
    return { on: !!v, x: +(i * w + 1.5).toFixed(1), y: +(42 - h).toFixed(1), width: +(w - 3).toFixed(1), height: +h.toFixed(1) };
  });
}

export function sparkPath(values) {
  const max = Math.max(...values, 1);
  const n = values.length;
  const pts = values.map((v, i) => [(i / (n - 1)) * 160, 38 - (v / max) * 32]);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  return { line, area: `${line} L160 44 L0 44 Z` };
}

/** A deterministic mini waveform so every recording card has its own look. */
export function waveBars(seed) {
  const n = 34;
  let x = (seed * 9301 + 49297) % 233280;
  const bars = [];
  for (let i = 0; i < n; i++) {
    x = (x * 9301 + 49297) % 233280;
    const h = Math.max(0.14, (x / 233280) * (0.4 + 0.6 * Math.abs(Math.sin(i * 0.37 + seed))));
    bars.push({ x: +((i * 100) / n + 0.4).toFixed(2), y: +(40 - h * 40).toFixed(1), height: +(h * 40).toFixed(1) });
  }
  return bars;
}

/** "+25%" style badge comparing the last 7 days with the 7 before. Returns null when there is nothing to show. */
export function deltaInfo(current, previous) {
  if (!current && !previous) return null;
  if (!previous) return { text: "New", cls: "new" };
  const pct = Math.round(((current - previous) / previous) * 100);
  return {
    text: pct === 0 ? "0%" : `${pct > 0 ? "▲" : "▼"} ${Math.abs(pct)}%`,
    cls: pct > 0 ? "up" : pct < 0 ? "down" : "flat",
  };
}

export const sumOf = (arr, key) => arr.reduce((n, d) => n + (d[key] || 0), 0);

import { api } from "./api.js";
import { downloadBlob } from "./format.js";

/** CSV of every transcription matching `filters` (or all of them). Cells that look like formulas are neutralised. */
export async function exportCsv({ filters = {}, toast }) {
  const rows = [];
  for (let page = 1; ; page++) {
    const p = new URLSearchParams({ page, page_size: 100, sort: filters.sort || "newest" });
    if (filters.q) p.set("q", filters.q);
    if (filters.language) p.set("language", filters.language);
    const data = await api(`/api/transcriptions?${p}`);
    rows.push(...data.items);
    if (page >= data.pages) break;
  }
  if (!rows.length) { toast("There is nothing to export.", "info"); return; }
  // Cells starting with = + - @ would be executed as formulas by spreadsheet apps: neutralise them.
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const cols = ["id", "title", "language", "provider", "duration_seconds", "word_count", "created_at", "text"];
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n");
  downloadBlob(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }), `transcriptions-${new Date().toISOString().slice(0, 10)}.csv`);
  toast(`Exported ${rows.length} transcription${rows.length === 1 ? "" : "s"}.`, "success");
}

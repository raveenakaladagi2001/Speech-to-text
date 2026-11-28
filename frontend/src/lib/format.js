export const fmtClock = (s) => {
  s = Math.max(0, Math.round(s));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

export const fmtDuration = (s) => {
  s = Math.round(s || 0);
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
};

export const fmtDate = (iso) =>
  new Date(iso).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export const fmtAgo = (iso) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 45) return "Just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
};

export const SHORT_LANG = { auto: "Auto", "hi-en": "Hinglish" };
export const LANG_ORDER = ["en", "hi", "kn", "hi-en", "auto"];
export const HERO_LANGS = [["en", "English"], ["hi", "हिन्दी"], ["kn", "ಕನ್ನಡ"], ["hi-en", "Hinglish"], ["auto", "Auto-detect"]];

export const countWords = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);

export const defaultTitle = (text) => {
  const words = text.split(/\s+/).slice(0, 6).join(" ");
  return (words.length > 60 ? words.slice(0, 60) : words) + (text.split(/\s+/).length > 6 ? "…" : "");
};

export const withTimeout = (promise, ms, message = "Timed out") =>
  new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });

const AUDIO_TYPES = { wav: "audio/wav", mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", flac: "audio/flac", webm: "audio/webm" };
export const guessAudioType = (name) => AUDIO_TYPES[(name.split(".").pop() || "").toLowerCase()] || "audio/mpeg";

export const audioDuration = (file) =>
  new Promise((resolve) => {
    const a = new Audio();
    const url = URL.createObjectURL(file);
    const done = (v) => { URL.revokeObjectURL(url); resolve(v); };
    a.preload = "metadata";
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => done(0);
    setTimeout(() => done(0), 3000);
    a.src = url;
  });

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const slug = (title, fallback) => title.replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || fallback;

export function downloadText(title, text, kind = "txt") {
  const body = kind === "md" ? `# ${title}\n\n${text}\n` : `${title}\n${"=".repeat(Math.min(title.length, 60))}\n\n${text}\n`;
  downloadBlob(new Blob([body], { type: "text/plain;charset=utf-8" }), `${slug(title, "transcription")}.${kind === "md" ? "md" : "txt"}`);
}

export const debounce = (fn, ms) => {
  let t;
  const wrapped = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
};

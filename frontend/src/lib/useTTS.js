import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api.js";

const FIRST_CHUNK = 110; // the first piece is short so playback starts quickly
const NEXT_CHUNK = 380; // later pieces are prepared while the previous one is playing
const DEVANAGARI = /[ऀ-ॿ]/;

/** Split text into sentence-sized pieces: the first small, the rest larger. Never cuts a word in half. */
export function splitForSpeech(text) {
  const sentences = text.replace(/\r/g, "").split(/(?<=[.!?।॥])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const chunks = [];
  let current = "";
  const limit = () => (chunks.length ? NEXT_CHUNK : FIRST_CHUNK);
  const push = () => { if (current) { chunks.push(current); current = ""; } };
  for (let sentence of sentences) {
    while (sentence.length > limit()) { // a very long sentence: cut at the last space or comma before the limit
      let cut = Math.max(sentence.lastIndexOf(" ", limit()), sentence.lastIndexOf(",", limit()));
      if (cut < limit() / 2) cut = limit();
      if (current) push();
      chunks.push(sentence.slice(0, cut).trim());
      sentence = sentence.slice(cut).trim();
    }
    if (current && current.length + 1 + sentence.length > limit()) push();
    current = current ? `${current} ${sentence}` : sentence;
  }
  push();
  return chunks;
}

/**
 * "Listen": read text aloud through the backend's /api/tts. The text is read piece by piece (first piece quickly, the
 * next one fetched while the current one plays), so long transcripts start speaking after about a second instead of
 * waiting for the whole text to be synthesised. `key` identifies which button started it so it can show Loading… / Stop.
 */
export function useTTS({ toast, getLimit }) {
  const [state, setState] = useState({ key: null, phase: null }); // phase: "loading" | "playing" | null
  const ref = useRef({ audio: null, key: null, urls: new Set(), abort: null });
  const latest = useRef({ toast, getLimit });
  latest.current = { toast, getLimit };

  const stop = useCallback(() => {
    const r = ref.current;
    r.key = null;
    r.audio?.pause();
    r.audio = null;
    r.urls.forEach((u) => URL.revokeObjectURL(u));
    r.urls.clear();
    r.abort?.(); // wakes a pending "wait for this piece to finish"
    r.abort = null;
    setState((s) => (s.key === null ? s : { key: null, phase: null }));
  }, []);

  const toggle = useCallback(async (key, text, language) => {
    const r = ref.current;
    if (r.key === key) { stop(); return; }
    stop();
    const limit = latest.current.getLimit() || 3000;
    const clipped = text.length > limit;
    const spoken = text.slice(0, limit);
    // Mixed text containing Hindi script is read with the Hindi voice throughout (not switched sentence by sentence).
    const lang = (language === "auto" || language === "hi-en") && DEVANAGARI.test(spoken) ? "hi" : language;
    const chunks = splitForSpeech(spoken);
    if (!chunks.length) return;
    r.key = key;
    setState({ key, phase: "loading" });

    const fetchChunk = async (piece) => {
      const res = await api("/api/tts", { method: "POST", body: { text: piece, language: lang }, raw: true });
      const url = URL.createObjectURL(await res.blob());
      if (r.key !== key) { URL.revokeObjectURL(url); return null; } // cancelled meanwhile
      r.urls.add(url);
      return url;
    };

    try {
      let next = fetchChunk(chunks[0]);
      for (let i = 0; i < chunks.length; i++) {
        const url = await next;
        if (r.key !== key || !url) return;
        next = i + 1 < chunks.length ? fetchChunk(chunks[i + 1]) : null; // prepare the following piece now
        next?.catch(() => {}); // an error is reported when we get to that piece
        await new Promise((resolve, reject) => {
          const audio = new Audio(url);
          r.audio = audio;
          r.abort = resolve;
          audio.onended = resolve;
          audio.onerror = () => reject(new Error("Could not play audio."));
          audio.play().then(() => { if (r.key === key) setState({ key, phase: "playing" }); }, reject);
        });
        r.urls.delete(url);
        URL.revokeObjectURL(url);
        if (i === 0 && clipped && r.key === key) latest.current.toast(`Only the first ${limit.toLocaleString()} characters are read aloud.`, "info");
      }
    } catch (e) {
      if (r.key === key) latest.current.toast(e.message || "Text-to-speech failed.", "error");
    }
    if (r.key === key) stop(); // finished reading
  }, [stop]);

  useEffect(() => stop, [stop]);
  return { ...state, toggle, stop };
}

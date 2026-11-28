import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api.js";

/**
 * "Listen": read text aloud through the backend's /api/tts. One clip plays at a time; `key` identifies which button
 * started it so that button can show Loading… / Stop.
 */
export function useTTS({ toast, getLimit }) {
  const [state, setState] = useState({ key: null, phase: null }); // phase: "loading" | "playing" | null
  const ref = useRef({ audio: null, url: null, key: null });
  const latest = useRef({ toast, getLimit });
  latest.current = { toast, getLimit };

  const stop = useCallback(() => {
    const r = ref.current;
    r.audio?.pause();
    if (r.url) URL.revokeObjectURL(r.url);
    r.audio = r.url = r.key = null;
    setState((s) => (s.key === null ? s : { key: null, phase: null }));
  }, []);

  const toggle = useCallback(async (key, text, language) => {
    const r = ref.current;
    if (r.key === key && (r.audio || r.key)) { stop(); return; }
    stop();
    const limit = latest.current.getLimit() || 3000;
    const clipped = text.length > limit;
    r.key = key;
    setState({ key, phase: "loading" });
    try {
      const res = await api("/api/tts", { method: "POST", body: { text: text.slice(0, limit), language }, raw: true });
      const blob = await res.blob();
      if (r.key !== key) return; // cancelled meanwhile
      r.url = URL.createObjectURL(blob);
      r.audio = new Audio(r.url);
      r.audio.onended = () => stop();
      r.audio.onerror = () => { latest.current.toast("Could not play audio.", "error"); stop(); };
      await r.audio.play();
      if (r.key !== key) return;
      setState({ key, phase: "playing" });
      if (clipped) latest.current.toast(`Only the first ${limit.toLocaleString()} characters are read aloud.`, "info");
    } catch (e) {
      if (r.key === key) latest.current.toast(e.message || "Text-to-speech failed.", "error");
      stop();
    }
  }, [stop]);

  useEffect(() => stop, [stop]);
  return { ...state, toggle, stop };
}

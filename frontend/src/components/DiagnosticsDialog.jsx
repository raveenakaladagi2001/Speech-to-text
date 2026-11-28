import { useEffect, useRef, useState } from "react";
import { useApp } from "../AppContext.js";
import { API_BASE, WS_BASE } from "../lib/api.js";
import { withTimeout } from "../lib/format.js";
import { Dialog } from "./Dialog.jsx";
import { Icon } from "./Icon.jsx";

const STEPS = [
  ["backend", "Backend is running"],
  ["engine", "Speech engine is configured"],
  ["gemini", "Speech service is reachable"],
  ["mic", "Microphone is available"],
  ["signal", "Microphone can hear you"],
  ["audio", "Audio engine loads"],
  ["socket", "Live connection works"],
];
const WORKLET_URL = `${import.meta.env.BASE_URL}pcm-worklet.js`;
const initialRows = () => Object.fromEntries(STEPS.map(([id]) => [id, { state: "idle", detail: "Waiting…" }]));

/** Tests every step between the microphone and the speech service. Opening the dialog starts a run. */
export function DiagnosticsDialog({ open, runToken, onClose }) {
  const { config } = useApp();
  const [rows, setRows] = useState(initialRows);
  const [summary, setSummary] = useState({ state: "", text: "" });
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const configRef = useRef(config);
  configRef.current = config;

  const run = async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    setSummary({ state: "", text: "" });
    setRows(initialRows());

    const set = (id, state, text, hint) => setRows((r) => ({ ...r, [id]: { state, detail: text + (hint ? `. ${hint}` : "") } }));
    const step = async (id, fn) => {
      set(id, "run", "Checking…");
      try { const r = await fn(); set(id, r.state, r.detail, r.hint); return r.state; } catch (e) { set(id, "fail", e.message || String(e)); return "fail"; }
    };
    const where = API_BASE || location.origin;
    const result = {};
    let stream = null;

    result.backend = await step("backend", async () => {
      const t = performance.now();
      const res = await withTimeout(fetch(`${API_BASE}/api/health`), 6000, "no answer").catch(() => null);
      if (!res || !res.ok) return { state: "fail", detail: `Cannot reach ${where}`, hint: "Start the backend: in the backend folder run  python manage.py runserver" };
      return { state: "ok", detail: `Connected to ${where} (${Math.round(performance.now() - t)} ms)` };
    });
    result.engine = await step("engine", async () => {
      const pr = configRef.current?.provider;
      if (!pr) return { state: "fail", detail: "Configuration did not load", hint: "Reload the page" };
      return pr.ready ? { state: "ok", detail: pr.message } : { state: "fail", detail: pr.message, hint: "Add GEMINI_API_KEY to backend/.env and restart the backend" };
    });
    result.gemini = await step("gemini", async () => {
      if (result.backend === "fail" || result.engine === "fail") return { state: "skip", detail: "Skipped until the steps above pass" };
      const res = await withTimeout(fetch(`${API_BASE}/api/health/stt`), 15000, "No answer within 15 seconds");
      const data = await res.json().catch(() => ({}));
      return res.ok
        ? { state: "ok", detail: "The speech service accepted a test session" }
        : { state: "fail", detail: data.message || `HTTP ${res.status}`, hint: "Check your internet connection and that the API key is valid" };
    });
    result.mic = await step("mic", async () => {
      if (!navigator.mediaDevices?.getUserMedia) return { state: "fail", detail: "This browser cannot use the microphone on this address", hint: "Use Chrome or Edge on http://localhost or https" };
      try {
        stream = await withTimeout(navigator.mediaDevices.getUserMedia({ audio: true }), 20000, "Still waiting for permission. Choose Allow in the browser prompt");
      } catch (e) {
        const hint = e.name === "NotAllowedError" ? "Click the lock icon in the address bar and allow the microphone"
          : e.name === "NotFoundError" ? "Plug in or enable a microphone in your system sound settings"
          : e.name === "NotReadableError" ? "Another app is using the microphone. Close it and run the check again" : "";
        return { state: "fail", detail: e.name === "NotAllowedError" ? "Microphone access is blocked" : e.message, hint };
      }
      return { state: "ok", detail: `Using “${stream.getAudioTracks()[0]?.label || "default microphone"}”` };
    });
    result.signal = await step("signal", async () => {
      if (!stream) return { state: "skip", detail: "Skipped (no microphone)" };
      set("signal", "run", "Say a few words now…");
      const ctx = new AudioContext();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(analyser);
      await ctx.resume().catch(() => {});
      const buf = new Float32Array(analyser.fftSize);
      let peak = 0;
      const end = performance.now() + 3000;
      while (performance.now() < end) {
        analyser.getFloatTimeDomainData(buf);
        for (const v of buf) peak = Math.max(peak, Math.abs(v));
        await new Promise((r) => setTimeout(r, 50));
      }
      ctx.close().catch(() => {});
      const pct = Math.round(peak * 100);
      return peak > 0.02
        ? { state: "ok", detail: `Hearing you (peak level ${pct}%)` }
        : { state: "warn", detail: `Very quiet (peak level ${pct}%)`, hint: "Speak closer, raise the input volume, or choose another microphone in your system settings" };
    });
    stream?.getTracks().forEach((t) => t.stop());
    result.audio = await step("audio", async () => {
      const ctx = new AudioContext();
      try {
        await withTimeout(ctx.audioWorklet.addModule(WORKLET_URL), 8000, "The audio engine did not load in time");
        return { state: "ok", detail: "Audio engine loaded" };
      } finally { ctx.close().catch(() => {}); }
    });
    result.socket = await step("socket", async () => {
      if (result.gemini !== "ok") return { state: "skip", detail: "Skipped until the speech service is reachable" };
      return new Promise((resolve) => {
        const ws = new WebSocket(`${WS_BASE}/ws/transcribe?language=auto`);
        const t = setTimeout(() => { ws.close(); resolve({ state: "fail", detail: "No answer within 10 seconds" }); }, 10000);
        ws.onmessage = (e) => {
          const m = JSON.parse(e.data);
          clearTimeout(t); ws.close();
          resolve(m.type === "ready" ? { state: "ok", detail: "Live connection established" } : { state: "fail", detail: m.message || "The server refused the connection" });
        };
        ws.onerror = () => { clearTimeout(t); resolve({ state: "fail", detail: "WebSocket connection failed", hint: "Make sure this page's address is listed in CORS_ORIGINS in backend/.env" }); };
      });
    });

    const failed = Object.values(result).filter((s) => s === "fail").length;
    const warned = Object.values(result).includes("warn");
    setSummary({
      state: failed ? "fail" : warned ? "warn" : "ok",
      text: failed ? `${failed} check${failed === 1 ? "" : "s"} failed. Fix the red item${failed === 1 ? "" : "s"} above, then run the check again.`
        : warned ? "Everything works, but your microphone is very quiet." : "All checks passed. Recording should work now.",
    });
    runningRef.current = false;
    setRunning(false);
  };

  // Every "open" request (runToken changes) starts a fresh run.
  useEffect(() => { if (open) run(); }, [runToken]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Dialog open={open} onClose={onClose} className="dialog" aria-labelledby="diag-title">
      <div className="dialog-body">
        <header className="dialog-header">
          <div>
            <h2 id="diag-title">Recording check</h2>
            <p className="muted small">We test each step between your microphone and the speech service. Say a few words when asked.</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
        </header>
        <ol id="diag-list" className="diag-list">
          {STEPS.map(([id, label]) => (
            <li key={id} className="diag-item" data-state={rows[id].state}>
              <span className="diag-icon" aria-hidden="true" />
              <div><b>{label}</b><p className="diag-detail">{rows[id].detail}</p></div>
            </li>
          ))}
        </ol>
        <p id="diag-summary" className="diag-summary" role="status" data-state={summary.state || undefined}>{summary.text}</p>
        <footer className="dialog-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>
          <button type="button" id="diag-run" className="btn btn-primary" disabled={running} onClick={run}>Run checks</button>
        </footer>
      </div>
    </Dialog>
  );
}

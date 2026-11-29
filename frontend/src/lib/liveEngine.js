/**
 * Live transcription engine: microphone -> AudioWorklet (16 kHz PCM) -> WebSocket -> Django Channels consumer,
 * plus the browser's own recognizer for instant greyed-out preview words.
 *
 * It is a plain class kept in a ref by `useLive`. After every change it calls `render()`, and React components read
 * the public fields below (status, committed, interim, ...) while rendering.
 *
 * `getEnv()` returns the latest app services: { config, language(), prefs(), setPref, toast, confirm, tts, openDiagnostics }.
 */
import { api, API_BASE, WS_BASE } from "./api.js";
import { audioDuration, countWords, fmtClock, guessAudioType, withTimeout } from "./format.js";
import { loadPcmWorklet } from "./pcmWorklet.js";

const ACTIVE = ["connecting", "recording", "finalizing"];
const IDLE_LIKE = ["idle", "done", "error"];

export class LiveEngine {
  constructor(getEnv, render) {
    this.getEnv = getEnv;
    this.render = render;

    // --- state read by the UI
    this.status = "idle"; // idle | connecting | recording | finalizing | done | error
    this.statusLabel = "Ready";
    this.stageText = ""; // plain-language progress while connecting
    this.title = "";
    this.segments = [];
    this.committed = "";
    this.interim = "";
    this.finalText = "";
    this.duration = 0;
    this.language = "auto";
    this.paused = false;
    this.saved = false;
    this.level = 0;
    this.levels = [];
    this.limitLabel = "";
    this.epoch = 0; // bumped whenever the transcript is cleared (summary + find reset on it)
    this.finalSeq = 0; // bumped whenever a finished transcript arrives (triggers the automatic summary)
    this.flashSeq = 0; // bumped to replay the "final" highlight animation

    // --- internals
    this.ws = null; this.ctx = null; this.stream = null; this.node = null; this.rec = null;
    this.segCommitted = ""; this.sid = 0;
    this.startedAt = 0; this.timerId = null; this.pingId = null; this.readyTimer = null;
    this.pending = []; this.ready = false;
    this.pausedMs = 0; this.pausedAt = 0; this.maxLevel = 0; this.silentWarned = false; this.frozen = null;
    this.previewWords = []; this.previewStamps = []; this.previewDone = []; this.previewConsumed = 0;
    this.wantPreview = false; this.previewWarned = false;
    this.polishing = false; // the transcript is shown and its more accurate version is on the way
    this.polishLocked = false; // the user saved the draft: do not replace it
    this.awaitRefine = false; // nothing usable to show yet, waiting for the accurate version
    this.standby = null; // a connection to the server opened ahead of the click
    this.warmCtx = null; this.warmEngine = null; // an audio engine prepared ahead of the click
  }

  get env() { return this.getEnv(); }

  /** Seconds of actual recording (time spent paused is not counted). */
  get elapsed() {
    if (this.frozen !== null) return this.frozen;
    return this.liveElapsed();
  }

  liveElapsed() {
    if (!this.startedAt) return 0;
    const now = performance.now();
    return (now - this.startedAt - this.pausedMs - (this.paused ? now - this.pausedAt : 0)) / 1000;
  }

  /** Stop the clock (the timer keeps showing the length of the finished recording). */
  freeze() {
    if (this.frozen === null && this.startedAt) this.frozen = this.liveElapsed();
  }

  limitDisplay() {
    return this.isActive && this.limitLabel ? this.limitLabel : this.limitText();
  }

  get isActive() { return ACTIVE.includes(this.status); }
  get isIdleLike() { return IDLE_LIKE.includes(this.status); }

  get text() { return (this.finalText || `${this.committed} ${this.interim || this.previewTail()}`).trim(); }

  limitText() { return `Up to ${Math.round((this.env.config?.limits.max_session_seconds || 300) / 60)} min per recording`; }

  dispose() {
    this.render = () => {};
    this.teardown();
    this.closeSocket();
    this.dropStandby();
    this.closeWarmCtx();
  }

  setTitle(value) { this.title = value; this.render(); }

  setStatus(status, label) {
    this.status = status;
    this.statusLabel = label;
    if (!ACTIVE.includes(status)) this.limitLabel = this.limitText();
    this.render();
  }

  /* ------------------------------------------------------------- pause */
  togglePause() {
    if (this.status !== "recording") return;
    if (!this.paused) {
      this.paused = true;
      this.pausedAt = performance.now();
      this.level = 0;
      this.stopPreview();
      this.setStatus("recording", "Paused");
    } else {
      this.pausedMs += performance.now() - this.pausedAt;
      this.paused = false;
      this.pausedAt = 0;
      this.startPreview();
      this.setStatus("recording", "Recording");
    }
  }

  /* ------------------------------------------------- instant preview (browser recognizer) */
  /* Gemini only returns text after a pause, so these greyed-out words bridge the gap; Gemini's accurate text
     replaces them as it arrives. */
  startPreview() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    // The browser recognizer listens in ONE language, so it only helps when we know which. For Auto-detect a wrong
    // guess would show garbled text in the wrong script, so we rely on Gemini's phrase-level text there.
    const lang = { "hi-en": "hi-IN", en: "en-IN", hi: "hi-IN", kn: "kn-IN" }[this.language];
    this.previewWords = []; this.previewStamps = []; this.previewDone = []; this.previewConsumed = 0;
    if (!SR || !lang || this.env.prefs().preview === false) return;
    this.wantPreview = true;
    const rec = new SR();
    rec.continuous = true; rec.interimResults = true; rec.lang = lang;
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) this.previewDone.push(r[0].transcript.trim());
        else interim += r[0].transcript;
      }
      this.previewWords = `${this.previewDone.join(" ")} ${interim}`.trim().split(/\s+/).filter(Boolean);
      // Timestamp each word when it first appears: used to match preview words to Gemini phrases by time, which
      // works across scripts (word counts do not: "three thirty" vs "3:30" vs "तीन तीस").
      const now = performance.now();
      while (this.previewStamps.length < this.previewWords.length) this.previewStamps.push(now);
      this.previewStamps.length = this.previewWords.length;
      if (this.status === "recording" || this.status === "connecting") this.render();
    };
    rec.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      // Permission / language / service errors are permanent: stop retrying (it would loop forever).
      this.wantPreview = false;
      if (!this.previewWarned) {
        this.previewWarned = true;
        this.env.toast(`Instant preview unavailable (${e.error}). Text will still appear after each phrase.`, "warning");
      }
    };
    rec.onend = () => {
      if (this.wantPreview) setTimeout(() => { if (this.wantPreview) try { rec.start(); } catch { /* running */ } }, 250);
    };
    try { rec.start(); this.rec = rec; } catch { this.rec = null; }
  }

  stopPreview() {
    this.wantPreview = false;
    try { this.rec?.stop(); } catch { /* not running */ }
    this.rec = null;
  }

  /** Gemini committed more text: drop the preview words that were spoken before that phrase ended. */
  consumePreview() {
    if (!this.previewStamps.length) return;
    const cutoff = performance.now() - 1000; // a phrase is committed ~(silence window + processing) after it was spoken
    let n = 0;
    while (n < this.previewStamps.length && this.previewStamps[n] <= cutoff) n++;
    this.previewConsumed = Math.max(this.previewConsumed, n);
  }

  previewTail() {
    // Preview words are only valid during a live session; after reset/save/cancel they must never resurface.
    if (this.finalText || !this.previewWords.length || !ACTIVE.includes(this.status)) return "";
    return this.previewWords.slice(this.previewConsumed).join(" ");
  }

  clearPreview() {
    this.previewWords = []; this.previewStamps = []; this.previewDone = []; this.previewConsumed = 0;
  }

  /** Track when each confirmed phrase arrived so the live transcript can show a timeline. */
  trackSegments(committed) {
    const prev = this.segCommitted || "";
    const t = this.elapsed;
    if (committed.startsWith(prev)) {
      const added = committed.slice(prev.length).trim();
      if (added) this.segments.push({ t, text: added });
    } else {
      this.segments = committed ? [{ t: this.segments[0]?.t ?? t, text: committed }] : [];
    }
    this.segCommitted = committed;
  }

  /* ------------------------------------------------------------- timer */
  tick() {
    const { config, toast, setPref, openDiagnostics } = this.env;
    const elapsed = this.elapsed;
    const max = config.limits.max_session_seconds;
    if (!this.paused && !this.silentWarned && elapsed > 3 && this.maxLevel < 0.003 && this.wantPreview) {
      // Both recognizers share one microphone and on some systems one of them goes silent: protect the real recording.
      this.silentWarned = true;
      this.stopPreview();
      setPref("preview", false);
      toast("Instant words were switched off because they can compete with your microphone. You can turn them back on in Settings.", "warning", 10000);
    } else if (!this.paused && !this.silentWarned && elapsed > 3 && this.maxLevel < 0.003) {
      this.silentWarned = true;
      toast("We can't hear your microphone. Check that the right input device is selected and its volume is up.", "warning", 12000, { label: "Run a quick check", run: openDiagnostics });
    }
    this.limitLabel = `${fmtClock(max - elapsed)} remaining of ${Math.round(max / 60)} min`;
    this.render();
  }

  stage(text) {
    if (this.status !== "connecting") return;
    this.stageText = text;
    this.render();
  }

  /* ------------------------------------------------------------- start */
  async start() {
    if (!IDLE_LIKE.includes(this.status)) return;
    const env = this.env;
    if (!env.config.provider.ready) {
      env.toast(env.config.provider.message || "Speech service not configured.", "error", 9000, { label: "Run a quick check", run: env.openDiagnostics });
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) { env.toast("Microphone access is not supported in this browser (HTTPS or localhost required).", "error"); return; }
    if (this.text && !this.saved && !(await env.confirm({ title: "Replace current transcript?", message: "Starting a new recording discards the unsaved transcript.", okLabel: "Start new" }))) return;

    env.tts.stop();
    this.cancelPolish();
    const sid = ++this.sid; // every await below re-checks this: stop() during "Connecting" invalidates it
    this.startedAt = 0; this.frozen = null;
    this.committed = this.interim = this.finalText = "";
    this.pending = []; this.ready = false; this.levels = []; this.saved = false;
    this.maxLevel = 0; this.silentWarned = false; this.segments = []; this.segCommitted = "";
    this.paused = false; this.pausedMs = 0; this.pausedAt = 0;
    this.epoch++;
    this.language = env.language();
    this.setStatus("connecting", "Connecting…");
    this.clearPreview();

    // The slow parts run at the same time instead of one after another: the connection to the server (several network
    // round trips), the microphone permission, and the audio engine. Recording begins once the server AND the microphone
    // are both ready (see beginIfReady), so nothing waits for something it does not depend on.
    this.ready = false; this.audioReady = false; this.begun = false;
    this.openSocket(sid);
    this.stage("Waiting for microphone permission…");
    const engine = this.prepareAudioContext();
    engine.catch(() => {}); // a failure is reported below, where the engine is awaited

    // Microphone. The first time, the browser shows a permission prompt: say so, and don't wait silently.
    const permHint = setTimeout(() => {
      if (sid === this.sid && this.status === "connecting") env.toast("Waiting for microphone permission. Look for the prompt near the address bar and choose Allow.", "info", 9000);
    }, 4000);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      clearTimeout(permHint);
      if (sid !== this.sid) { stream.getTracks().forEach((t) => t.stop()); return; } // cancelled while the permission prompt was open
      this.stream = stream;
    } catch (e) {
      clearTimeout(permHint);
      if (sid !== this.sid) return;
      const denied = e.name === "NotAllowedError" || e.name === "SecurityError";
      this.fail(denied ? "Microphone permission was denied. Click the lock icon in the address bar and allow the microphone."
        : e.name === "NotFoundError" ? "No microphone was found. Plug one in or enable it in your system sound settings."
        : e.name === "NotReadableError" ? "Your microphone is being used by another app. Close it and try again." : `Could not access the microphone: ${e.message}`);
      return;
    }

    // Audio engine (never wait forever: a suspended context must not leave the UI stuck on "Connecting").
    this.startPreview();
    try {
      await engine;
      if (sid !== this.sid) return;
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.node = new AudioWorkletNode(this.ctx, "pcm-processor");
      this.node.port.onmessage = (e) => {
        if (e.data instanceof ArrayBuffer) this.sendAudio(e.data);
        else if (!this.paused) { this.level = e.data.level; this.maxLevel = Math.max(this.maxLevel, e.data.level); }
      };
      src.connect(this.node);
      // Keep the graph alive without audible output.
      const mute = this.ctx.createGain(); mute.gain.value = 0;
      this.node.connect(mute).connect(this.ctx.destination);
    } catch (e) {
      if (sid !== this.sid) return;
      this.fail(`Audio capture failed: ${e.message}`);
      return;
    }
    this.audioReady = true;
    this.beginIfReady();
  }

  /** Create the audio context and load the microphone processor (embedded in the app, so no network request). */
  prepareAudioContext() {
    const fresh = () => {
      try {
        this.ctx = new AudioContext({ sampleRate: 16000 });
      } catch {
        this.ctx = new AudioContext();
      }
      const ctx = this.ctx;
      return withTimeout(loadPcmWorklet(ctx), 8000, "the audio engine did not load in time")
        .then(() => withTimeout(ctx.resume(), 2500).catch(() => {}));
    };
    const warm = this.warmCtx;
    if (warm && warm.state !== "closed") { // prepared ahead of the click by prewarm(): nothing left to load
      const engine = this.warmEngine;
      this.ctx = warm; this.warmCtx = null; this.warmEngine = null;
      return engine.then(() => withTimeout(warm.resume(), 2500).catch(() => {})).catch(() => fresh());
    }
    return fresh();
  }

  /* ----------------------------------------------- getting ready ahead of the click */
  /**
   * Prepare to record before Start is pressed: open the connection to the server and start the speech session, and
   * load the audio engine. Pressing Start then only has to open the microphone. Cheap and safe to call often.
   */
  prewarm() {
    const env = this.env;
    if (!IDLE_LIKE.includes(this.status) || this.polishing || !env.config?.provider.ready) return;
    this.warmAudio();
    const hints = (env.prefs().hints || "").slice(0, 600).trim();
    const language = env.language();
    const key = `${language}|${hints}`;
    if (this.standby) {
      if (this.standby.key === key) return;
      this.dropStandby(); // the language or custom words changed
    }
    let ws;
    try {
      ws = new WebSocket(`${WS_BASE}/ws/transcribe?language=${encodeURIComponent(language)}${hints ? `&hints=${encodeURIComponent(hints)}` : ""}&warm=1`);
    } catch {
      return;
    }
    ws.binaryType = "arraybuffer";
    const sb = { ws, key, ready: false };
    sb.timer = setTimeout(() => this.dropStandby(sb), 110000); // the server closes unused ones at 120 s
    sb.pingTimer = setInterval(() => ws.readyState === 1 && ws.send('{"type":"ping"}'), 25000);
    ws.onmessage = (e) => {
      try {
        const m = JSON.parse(e.data);
        if (m.type === "ready") sb.ready = true;
        else if (m.type === "error" || m.type === "idle") this.dropStandby(sb);
      } catch { /* ignore */ }
    };
    ws.onerror = ws.onclose = () => this.dropStandby(sb); // quietly: a real Start opens a fresh connection and reports problems
    this.standby = sb;
  }

  dropStandby(sb = this.standby) {
    if (!sb) return;
    clearTimeout(sb.timer); clearInterval(sb.pingTimer);
    sb.ws.onmessage = sb.ws.onerror = sb.ws.onclose = null;
    try { sb.ws.close(); } catch { /* closed */ }
    if (this.standby === sb) this.standby = null;
  }

  warmAudio() {
    if (this.warmCtx && this.warmCtx.state !== "closed") return;
    let ctx;
    try {
      ctx = new AudioContext({ sampleRate: 16000 });
    } catch {
      try { ctx = new AudioContext(); } catch { return; }
    }
    this.warmCtx = ctx;
    this.warmEngine = loadPcmWorklet(ctx);
    this.warmEngine.catch(() => { if (this.warmCtx === ctx) this.closeWarmCtx(); });
  }

  closeWarmCtx() {
    const ctx = this.warmCtx;
    this.warmCtx = null; this.warmEngine = null;
    ctx?.close().catch(() => {});
  }

  /** Open the live connection to the server right away (or take over the standby one). It answers {"type":"ready"} when the speech session is up. */
  openSocket(sid) {
    const hints = (this.env.prefs().hints || "").slice(0, 600).trim();
    const sb = this.standby;
    if (sb && sb.key === `${this.language}|${hints}` && sb.ws.readyState <= 1) {
      // The connection was opened ahead of the click: take it over, it is usually ready already.
      this.standby = null;
      clearTimeout(sb.timer); clearInterval(sb.pingTimer);
      this.ws = sb.ws;
      this.ready = sb.ready;
    } else {
      this.dropStandby();
      this.ws = new WebSocket(`${WS_BASE}/ws/transcribe?language=${encodeURIComponent(this.language)}${hints ? `&hints=${encodeURIComponent(hints)}` : ""}`);
      this.ws.binaryType = "arraybuffer";
    }
    this.ws.onmessage = (e) => this.onMessage(JSON.parse(e.data));
    this.ws.onerror = () => { if (this.status === "connecting") this.fail("Could not connect to the transcription service. Is the backend running?"); };
    this.ws.onclose = () => this.onClose();
    this.pingId = setInterval(() => this.ws?.readyState === 1 && this.ws.send('{"type":"ping"}'), 15000);
    if (this.ready) return;
    // The free hosting plan puts the server to sleep when it is idle: the first connection after a pause can take up
    // to a minute. Say so instead of looking frozen.
    this.wakeTimer = setTimeout(() => {
      if (sid === this.sid && this.status === "connecting" && !this.ready) this.stage("Waking up the server… the first start after a quiet period can take up to a minute.");
    }, 5000);
    this.readyTimer = setTimeout(() => {
      if (sid === this.sid && this.status === "connecting" && !this.ready) this.fail("The speech service did not respond in time. Check that the backend is running, then try again.");
    }, 70000);
  }

  /** Start recording once both the server connection and the microphone are ready. */
  beginIfReady() {
    if (this.begun || !this.ready || !this.audioReady || this.status !== "connecting") return;
    this.begun = true;
    this.startedAt = performance.now();
    this.timerId = setInterval(() => this.tick(), 250);
    this.tick();
    this.setStatus("recording", "Recording");
    this.pending.forEach((b) => this.ws.send(b));
    this.pending = [];
  }

  /* ------------------------------------------------------ file upload */
  /** Transcribe an uploaded audio file through the HTTP endpoint (no microphone or live stream needed). */
  async transcribeFile(file) {
    const env = this.env;
    if (!file || !IDLE_LIKE.includes(this.status)) return;
    if (!env.config.provider.ready) { env.toast(env.config.provider.message || "Speech service not configured.", "error"); return; }
    const limit = env.config.limits.max_upload_mb || 18;
    if (file.size > limit * 1024 * 1024) { env.toast(`That file is too large. The limit is ${limit} MB.`, "error"); return; }
    if (this.text && !this.saved && !(await env.confirm({ title: "Replace current transcript?", message: "Transcribing a file discards the unsaved transcript.", okLabel: "Replace" }))) return;

    env.tts.stop();
    this.cancelPolish();
    const sid = ++this.sid;
    this.committed = this.interim = this.finalText = ""; this.saved = false; this.segments = []; this.segCommitted = "";
    this.clearPreview();
    this.epoch++;
    this.language = env.language();
    this.setStatus("finalizing", "Transcribing file…");
    const hints = (env.prefs().hints || "").slice(0, 600);
    const hintsParam = hints.trim() ? `&hints=${encodeURIComponent(hints)}` : "";
    try {
      const [data, seconds] = await Promise.all([
        api(`/api/transcribe?language=${encodeURIComponent(this.language)}${hintsParam}`, { method: "POST", rawBody: file, contentType: file.type || guessAudioType(file.name) }),
        audioDuration(file),
      ]);
      if (sid !== this.sid) return;
      this.finalText = (data.text || "").trim();
      this.duration = seconds;
      if (this.finalText) { this.flashSeq++; this.finalSeq++; }
      else env.toast("No speech was found in that file.", "warning");
      if (!this.title.trim()) this.title = file.name.replace(/\.[^.]+$/, "").slice(0, 200);
      this.setStatus("done", this.finalText ? "Done" : "No speech detected");
    } catch (e) {
      if (sid !== this.sid) return;
      this.setStatus("error", "Error");
      env.toast(e.message, "error", 9000);
    }
  }

  sendAudio(buf) {
    if (!this.ws || this.paused || this.status === "finalizing" || this.status === "done") return;
    if (!this.ready) { if (this.pending.length < 100) this.pending.push(buf); return; }
    if (this.ws.readyState === 1) this.ws.send(buf);
  }

  /* ---------------------------------------------------- server messages */
  onMessage(m) {
    const env = this.env;
    switch (m.type) {
      case "ready":
        clearTimeout(this.readyTimer); clearTimeout(this.wakeTimer);
        this.ready = true;
        this.beginIfReady();
        break;
      case "transcript":
        if ((m.committed || "").length > this.committed.length) this.consumePreview();
        this.trackSegments(m.committed || "");
        this.committed = m.committed || ""; this.interim = m.interim || "";
        this.render();
        break;
      case "status":
        if (m.state === "finalizing") this.setStatus("finalizing", "Finalizing…");
        break;
      case "notice":
        env.toast(m.message, m.code === "bad_frame" ? "warning" : "info");
        break;
      case "final":
        this.finalText = (m.text || "").trim();
        this.duration = m.duration_seconds || 0;
        if (m.refining) {
          // Show the transcript right away; the more accurate version arrives a moment later ("refined").
          this.releaseAudio(); clearInterval(this.timerId);
          if (this.finalText) {
            this.polishing = true; this.polishLocked = false; this.flashSeq++;
            this.setStatus("done", "Done");
          } else {
            this.awaitRefine = true; // nothing usable yet: wait for the accurate version
            this.setStatus("finalizing", "Improving accuracy…");
          }
          break;
        }
        this.teardown();
        if (this.finalText) { this.flashSeq++; this.finalSeq++; }
        else env.toast("No speech was detected. Try again closer to the microphone.", "warning");
        this.setStatus("done", this.finalText ? "Done" : "No speech detected");
        break;
      case "refined":
        this.endPolish((m.text || "").trim());
        break;
      case "error":
        if (this.polishing || this.awaitRefine) { this.endPolish(""); break; } // keep the transcript we already have
        this.fail(m.message);
        break;
      default:
    }
  }

  onClose() {
    if (this.polishing || this.awaitRefine) { this.endPolish(""); return; }
    if (this.status === "recording" || this.status === "connecting") this.fail("Connection to the server was lost.");
    else if (this.status === "finalizing") {
      this.finalText = (this.committed + this.interim).trim();
      this.teardown();
      this.setStatus("done", "Done");
    }
  }

  /** The accurate version arrived (text is empty when it was not any better): swap it in unless the draft was saved. */
  endPolish(text) {
    const env = this.env;
    if (this.awaitRefine) {
      this.awaitRefine = false;
      this.finalText = text || `${this.committed} ${this.interim}`.trim();
      if (this.finalText) { this.flashSeq++; this.finalSeq++; }
      else env.toast("No speech was detected. Try again closer to the microphone.", "warning");
      this.closeSocket();
      this.setStatus("done", this.finalText ? "Done" : "No speech detected");
      return;
    }
    if (!this.polishing) return;
    this.polishing = false;
    if (text && !this.polishLocked) { this.finalText = text; this.flashSeq++; }
    this.finalSeq++; // the automatic summary now runs on the final text
    this.closeSocket();
    this.render();
  }

  /** The user saved the draft: keep exactly that text (do not swap in the accurate version afterwards). */
  lockDraft() { if (this.polishing) this.polishLocked = true; }

  cancelPolish() {
    this.polishing = false; this.awaitRefine = false; this.polishLocked = false;
    this.closeSocket();
  }

  /** Close the server connection (the recording itself is already over). */
  closeSocket() {
    clearInterval(this.pingId); clearTimeout(this.readyTimer); clearTimeout(this.wakeTimer);
    if (this.ws) {
      this.ws.onclose = this.ws.onerror = this.ws.onmessage = null;
      try { this.ws.close(); } catch { /* closed */ }
    }
    this.ws = null; this.ready = false; this.pending = [];
  }

  /* ------------------------------------------------------------- stop */
  stop() {
    if (this.status === "connecting") {
      this.sid++; // invalidate the pending start()
      this.teardown();
      this.clearPreview();
      this.committed = this.interim = "";
      this.setStatus("idle", "Ready");
      return;
    }
    if (this.status !== "recording") return;
    this.freeze();
    this.paused = false;
    this.setStatus("finalizing", "Finalizing…");
    this.releaseAudio();
    if (this.ws?.readyState === 1) this.ws.send('{"type":"stop"}');
  }

  toggleRecording() {
    if (this.status === "recording" || this.status === "connecting") this.stop();
    else this.start();
  }

  fail(message) {
    const { toast, openDiagnostics } = this.env;
    this.sid++;
    this.duration = this.elapsed;
    const had = `${this.committed} ${this.interim}`.trim() || this.previewWords.join(" ") || "";
    this.teardown();
    this.finalText = had;
    this.setStatus("error", "Error");
    toast(message, "error", 10000, { label: "Run a quick check", run: openDiagnostics });
  }

  releaseAudio() {
    this.freeze();
    this.stopPreview();
    try { this.node?.disconnect(); } catch { /* already disconnected */ }
    this.node = null;
    this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null;
    this.ctx?.close().catch(() => {}); this.ctx = null;
    this.level = 0;
  }

  teardown() {
    this.releaseAudio();
    clearInterval(this.timerId); clearInterval(this.pingId); clearTimeout(this.readyTimer); clearTimeout(this.wakeTimer);
    if (this.ws) {
      this.ws.onclose = this.ws.onerror = this.ws.onmessage = null;
      try { this.ws.close(); } catch { /* closed */ }
    }
    this.ws = null; this.ready = false; this.audioReady = false; this.begun = false; this.pending = []; this.paused = false;
  }

  /** Clear the transcript (after saving or discarding). */
  reset() {
    this.env.tts.stop();
    this.cancelPolish();
    this.clearPreview();
    this.committed = this.interim = this.finalText = ""; this.saved = false; this.duration = 0; this.segments = []; this.segCommitted = "";
    this.title = "";
    this.levels = [];
    this.startedAt = 0; this.frozen = null;
    this.epoch++;
    this.setStatus("idle", "Ready");
  }

  /** Reset button: stop whatever is running (recording, connecting, processing), throw the transcript away and get ready again. */
  restart() {
    this.sid++; // invalidate a pending start()
    this.teardown();
    this.reset();
  }

  markSaved() { this.saved = true; }

  get wordCount() { return countWords(this.text); }

  /** True when leaving the page would lose something. */
  get hasUnsavedWork() { return ACTIVE.includes(this.status) || (!!this.text && !this.saved); }
}

export { API_BASE };

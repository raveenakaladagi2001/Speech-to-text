/**
 * The microphone processor, embedded in the app instead of being a separate file.
 * A separate file costs a network round trip every time a recording starts (several hundred milliseconds on a slow
 * connection); embedded, it loads instantly from memory.
 *
 * It captures mic audio, downsamples to 16 kHz mono PCM16 and posts ~100 ms chunks to the main thread, plus a level
 * reading for the meter.
 */
const SOURCE = `
class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.pos = 0; // fractional read position in the incoming stream
    this.out = new Int16Array(1600);
    this.n = 0;
    this.sumSq = 0;
    this.sumN = 0;
    this.blocks = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    // Linear-interpolated resampling (no-op ratio of 1 when the context already runs at 16 kHz).
    while (this.pos < ch.length) {
      const i = Math.floor(this.pos);
      const frac = this.pos - i;
      const a = ch[i];
      const b = ch[Math.min(i + 1, ch.length - 1)];
      const s = Math.max(-1, Math.min(1, a + (b - a) * frac));
      this.out[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      this.pos += this.ratio;
      if (this.n === this.out.length) {
        const buf = this.out.slice().buffer;
        this.port.postMessage(buf, [buf]);
        this.n = 0;
      }
    }
    this.pos -= ch.length;

    // Level for the meter: RMS over ~6 blocks (~16 ms each) instead of a message per block.
    for (let i = 0; i < ch.length; i++) this.sumSq += ch[i] * ch[i];
    this.sumN += ch.length;
    if (++this.blocks === 6) {
      this.port.postMessage({ level: Math.sqrt(this.sumSq / this.sumN) });
      this.sumSq = this.sumN = this.blocks = 0;
    }
    return true;
  }
}

registerProcessor("pcm-processor", PCMProcessor);
`;

let blobUrl = null;

/** Register the "pcm-processor" worklet on an AudioContext (no network request). */
export function loadPcmWorklet(ctx) {
  if (!blobUrl) blobUrl = URL.createObjectURL(new Blob([SOURCE], { type: "text/javascript" }));
  return ctx.audioWorklet.addModule(blobUrl);
}

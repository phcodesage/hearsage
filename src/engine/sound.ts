import { PEAKS_PER_SECOND, RATE } from './protocol';

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Streaming resampler to 16 kHz: a windowed-sinc filter with one table row per phase. */
export class Resampler {
  private taps: Float32Array[] = [];
  private up: number;
  private down: number;
  private half: number;
  private tail = new Float32Array(0);
  /** Input index of tail[0]. */
  private base = 0;
  private outIndex = 0;

  constructor(readonly from: number) {
    const g = gcd(from, RATE);
    this.up = RATE / g;
    this.down = from / g;
    const ratio = Math.max(1, from / RATE);
    this.half = Math.ceil(12 * ratio);
    if (from === RATE) return;
    const cut = 0.94 / ratio;
    for (let p = 0; p < this.up; p++) {
      const frac = p / this.up;
      const row = new Float32Array(this.half * 2);
      let sum = 0;
      for (let i = 0; i < row.length; i++) {
        const x = i - this.half + 1 - frac;
        const sinc = x === 0 ? 1 : Math.sin(Math.PI * x * cut) / (Math.PI * x * cut);
        const win = 0.5 + 0.5 * Math.cos((Math.PI * x) / (this.half + 1));
        row[i] = sinc * win;
        sum += row[i];
      }
      for (let i = 0; i < row.length; i++) row[i] /= sum;
      this.taps.push(row);
    }
  }

  push(input: Float32Array, last = false): Float32Array {
    if (this.from === RATE) return input;
    const pad = last ? this.half + 1 : 0;
    const lead = this.base === 0 && this.tail.length === 0 && this.outIndex === 0 ? this.half : 0;
    if (lead) this.base = -lead;
    const buf = new Float32Array(this.tail.length + lead + input.length + pad);
    buf.set(this.tail, 0);
    buf.set(input, this.tail.length + lead);
    const endIndex = this.base + buf.length;
    const out: number[] = [];
    let need = 0;
    for (;;) {
      const pos = this.outIndex * this.down;
      const whole = Math.floor(pos / this.up);
      need = whole - this.half + 1;
      if (whole + this.half >= endIndex) break;
      const row = this.taps[pos % this.up];
      const at = need - this.base;
      let sum = 0;
      for (let i = 0; i < row.length; i++) sum += buf[at + i] * row[i];
      out.push(sum);
      this.outIndex++;
    }
    const keep = Math.max(0, Math.min(buf.length, need - this.base));
    this.tail = buf.slice(keep);
    this.base += keep;
    return Float32Array.from(out);
  }
}

/** The whole recording as 16 kHz mono, held as 16-bit so an hour takes about 115 MB. */
export class Tape {
  data: Int16Array;
  length = 0;

  constructor(seconds: number) {
    this.data = new Int16Array(Math.ceil((Math.max(1, seconds) + 2) * RATE));
  }

  push(samples: Float32Array) {
    if (this.length + samples.length > this.data.length) {
      const grown = new Int16Array(Math.ceil((this.length + samples.length) * 1.25));
      grown.set(this.data.subarray(0, this.length));
      this.data = grown;
    }
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i];
      this.data[this.length + i] = v >= 1 ? 32767 : v <= -1 ? -32768 : v * 32767;
    }
    this.length += samples.length;
  }

  get seconds() {
    return this.length / RATE;
  }

  slice(from: number, to: number): Float32Array {
    const a = Math.max(0, Math.round(from * RATE));
    const b = Math.min(this.length, Math.round(to * RATE));
    const out = new Float32Array(Math.max(0, b - a));
    for (let i = 0; i < out.length; i++) out[i] = this.data[a + i] / 32768;
    return out;
  }

  peaks(): Uint8Array {
    const step = RATE / PEAKS_PER_SECOND;
    const out = new Uint8Array(Math.ceil(this.length / step));
    let top = 1;
    const raw = new Float32Array(out.length);
    for (let i = 0; i < out.length; i++) {
      let sum = 0;
      const end = Math.min(this.length, (i + 1) * step);
      for (let j = i * step; j < end; j++) sum += this.data[j] * this.data[j];
      raw[i] = Math.sqrt(sum / step);
      if (raw[i] > top) top = raw[i];
    }
    for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.pow(raw[i] / top, 0.6) * 255);
    return out;
  }
}

export type Span = { from: number; to: number };

/** Turns per-frame speech odds into spans, splitting any that outlast `longest`. */
export function spansFrom(odds: Float32Array, frame: number, total: number, longest = 27): Span[] {
  const quiet = Math.round(0.28 / frame);
  const pad = 0.18;
  const raw: Span[] = [];
  let on = -1;
  let hush = 0;
  for (let i = 0; i <= odds.length; i++) {
    const p = i < odds.length ? odds[i] : 0;
    if (on < 0) {
      if (p >= 0.5) {
        on = i;
        hush = 0;
      }
    } else if (p < 0.35 || i === odds.length) {
      hush++;
      if (hush >= quiet || i === odds.length) {
        const end = i - hush + 1;
        if ((end - on) * frame >= 0.16) raw.push({ from: on * frame, to: end * frame });
        on = -1;
      }
    } else hush = 0;
  }
  const padded = raw.map((s, i) => ({
    from: Math.max(0, s.from - Math.min(pad, i ? (s.from - raw[i - 1].to) / 2 : pad)),
    to: Math.min(total, s.to + Math.min(pad, i < raw.length - 1 ? (raw[i + 1].from - s.to) / 2 : pad)),
  }));
  const out: Span[] = [];
  for (const span of padded) {
    let from = span.from;
    while (span.to - from > longest) {
      // Cut a long unbroken run at its quietest moment in the last stretch that still fits.
      const a = Math.floor((from + longest * 0.6) / frame);
      const b = Math.min(odds.length - 1, Math.floor((from + longest) / frame));
      let cut = b;
      let low = Infinity;
      for (let i = a; i <= b; i++) {
        const v = odds[i] + (odds[i + 1] ?? 0);
        if (v < low) {
          low = v;
          cut = i;
        }
      }
      out.push({ from, to: cut * frame });
      from = cut * frame;
    }
    out.push({ from, to: span.to });
  }
  return out;
}

/** Packs spans into windows of up to `longest` seconds. Silence between them is left out. */
export function packSpans(spans: Span[], longest = 28): Span[][] {
  const packs: Span[][] = [];
  let now: Span[] = [];
  let size = 0;
  for (const s of spans) {
    const len = s.to - s.from;
    if (now.length && size + len > longest) {
      packs.push(now);
      now = [];
      size = 0;
    }
    now.push(s);
    size += len;
  }
  if (now.length) packs.push(now);
  return packs;
}

/**
 * Stretches of a pack where nobody was written down. A pack holds only speech, so a long one means
 * the listener skipped something. Times are the pack's own, and the words must be in order.
 */
export function skipped(words: { s: number; e: number }[], seconds: number, least = 2): Span[] {
  const out: Span[] = [];
  let from = 0;
  for (const w of [...words, { s: seconds, e: seconds }]) {
    if (w.s - from >= least) out.push({ from, to: w.s });
    from = Math.max(from, w.e);
  }
  return out;
}

/** Maps a time inside a packed window back to the recording. */
export function unpack(pack: Span[], t: number, end = false): number {
  let used = 0;
  for (let i = 0; i < pack.length; i++) {
    const len = pack[i].to - pack[i].from;
    const inside = end ? t <= used + len + 1e-6 : t < used + len - 1e-6;
    if (inside || i === pack.length - 1) return Math.min(pack[i].to, pack[i].from + Math.max(0, t - used));
    used += len;
  }
  return t;
}

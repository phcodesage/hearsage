/** Everything about turning timed words into readable captions. No DOM, no model code. */

export type Word = { t: string; s: number; e: number };

export type Cue = {
  id: string;
  start: number;
  end: number;
  /** What is shown. May hold "\n" when someone placed a line break by hand. */
  text: string;
  words: Word[];
};

export type Shape = {
  /** Longest line, in characters. */
  line: number;
  /** Lines per caption. */
  lines: number;
  /** Longest a caption may stay up, in seconds. */
  maxSeconds: number;
};

export const SHAPES: Record<'short' | 'standard' | 'long', Shape> = {
  short: { line: 18, lines: 2, maxSeconds: 2.6 },
  standard: { line: 37, lines: 2, maxSeconds: 6 },
  long: { line: 42, lines: 3, maxSeconds: 8 },
};

export const MIN_CUE = 0.3;
const MIN_READ = 0.9;
const SENTENCE_END = /[.!?…。？！]["'”’)\]]*$/;
const CLAUSE_END = /[,;:，、]["'”’)\]]*$/;
const NO_SPACE = /[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f\u0e80-\u0eff\u1000-\u109f\u1780-\u17ff]/;

let counter = 0;
export const cueId = () => `c${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Joins word tokens. Whisper marks a new word with a leading space, so glued scripts stay glued. */
export function joinWords(words: Word[]): string {
  return words.map((w) => w.t).join('').replace(/\s+/g, ' ').trim();
}

/** Forces word times to run forward and stay inside the recording. */
export function tidyWords(words: Word[], limit = Infinity): Word[] {
  const out: Word[] = [];
  let last = 0;
  for (const w of words) {
    if (!w.t.trim()) continue;
    let s = Number.isFinite(w.s) ? Math.max(w.s, last) : last;
    s = Math.min(s, limit);
    let e = Number.isFinite(w.e) ? Math.max(w.e, s + 0.04) : s + 0.2;
    e = Math.min(e, Math.max(limit, s + 0.02));
    out.push({ t: w.t, s, e });
    last = s;
  }
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i].e > out[i + 1].s) out[i].e = Math.max(out[i].s + 0.02, out[i + 1].s);
  }
  return out;
}

/** Where to cut an overfull caption: a sentence end, then a comma or pause, then the middle. */
function bestCut(words: Word[]): number {
  const total = joinWords(words).length;
  let best = words.length;
  let bestScore = -Infinity;
  let run = 0;
  for (let i = 1; i < words.length; i++) {
    run += words[i - 1].t.length;
    const share = run / total;
    let score = -Math.abs(share - 0.62) * 4;
    if (SENTENCE_END.test(words[i - 1].t)) score += 3;
    else if (CLAUSE_END.test(words[i - 1].t)) score += 1.6;
    score += Math.min(1.5, (words[i].s - words[i - 1].e) * 4);
    if (share < 0.25) score -= 3;
    if (score >= bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

export function groupWords(input: Word[], shape: Shape, limit = Infinity): Cue[] {
  const words = tidyWords(input, limit);
  const room = shape.line * shape.lines;
  const groups: Word[][] = [];
  let now: Word[] = [];

  const fits = (list: Word[]) => {
    const text = joinWords(list);
    return (
      text.length <= room &&
      wrap(text, shape.line).split('\n').length <= shape.lines &&
      list[list.length - 1].e - list[0].s <= shape.maxSeconds
    );
  };

  for (const w of words) {
    if (now.length) {
      const prev = now[now.length - 1];
      const gap = w.s - prev.e;
      const length = joinWords(now).length;
      const ended = SENTENCE_END.test(prev.t);
      if (gap >= 0.7 || (ended && (length >= room * 0.3 || gap >= 0.25))) {
        groups.push(now);
        now = [];
      }
    }
    now.push(w);
    while (now.length > 1 && !fits(now)) {
      const cut = Math.min(bestCut(now), now.length - 1);
      groups.push(now.slice(0, cut));
      now = now.slice(cut);
    }
  }
  if (now.length) groups.push(now);

  // One stray word reads badly on its own, so hand it to a neighbour when there is room.
  for (let i = 1; i < groups.length; i++) {
    const a = groups[i - 1];
    const b = groups[i];
    if (b.length === 1 && b[0].s - a[a.length - 1].e < 0.5 && fits([...a, ...b])) {
      groups.splice(i - 1, 2, [...a, ...b]);
      i--;
    }
  }

  const cues = groups.map((g) => ({
    id: cueId(),
    start: g[0].s,
    end: g[g.length - 1].e,
    text: joinWords(g),
    words: g,
  }));

  // Hold each caption long enough to read, and close flickers between neighbours.
  cues.forEach((c, i) => {
    const next = cues[i + 1]?.start ?? limit;
    const wish = Math.max(c.end + 0.25, c.start + MIN_READ);
    c.end = Math.min(wish, next);
    if (next - c.end < 0.2) c.end = next;
    if (!Number.isFinite(c.end)) c.end = wish;
    if (c.end - c.start < MIN_CUE) c.end = Math.min(c.start + MIN_CUE, next);
  });
  return cues;
}

/** Breaks a caption into lines of about equal length. Hand-placed breaks win. */
export function wrap(text: string, line: number): string {
  const clean = text.trim();
  if (clean.includes('\n') || clean.length <= line) return clean;
  if (NO_SPACE.test(clean) && !clean.includes(' ')) {
    const out: string[] = [];
    const chars = [...clean];
    const count = Math.ceil(chars.length / line);
    const each = Math.ceil(chars.length / count);
    for (let i = 0; i < chars.length; i += each) out.push(chars.slice(i, i + each).join(''));
    return out.join('\n');
  }
  const parts = clean.split(/\s+/);
  const greedy = (max: number) => {
    const rows: string[] = [];
    let row = '';
    for (const p of parts) {
      if (row && row.length + 1 + p.length > max) {
        rows.push(row);
        row = p;
      } else row = row ? `${row} ${p}` : p;
    }
    if (row) rows.push(row);
    return rows;
  };
  const base = greedy(line);
  // Tighten the measure while the number of lines stays the same: that balances them.
  let best = base;
  for (let max = line - 1; max > 6; max--) {
    const rows = greedy(max);
    if (rows.length !== base.length || rows.some((r) => r.length > line)) break;
    best = rows;
  }
  return best.join('\n');
}

/** After an edit, keep the times of words that survived and spread the rest between them. */
export function retime(cue: Cue, text: string): Cue {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return { ...cue, text, words: [] };
  const old = cue.words;
  const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (old.length === tokens.length) {
    return { ...cue, text, words: tokens.map((t, i) => ({ ...old[i], t: ` ${t}` })) };
  }
  const n = old.length;
  const m = tokens.length;
  const grid = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      grid[i][j] = key(old[i].t) === key(tokens[j]) ? grid[i + 1][j + 1] + 1 : Math.max(grid[i + 1][j], grid[i][j + 1]);
  const match: (Word | null)[] = new Array(m).fill(null);
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (key(old[i].t) === key(tokens[j])) match[j++] = old[i++];
    else if (grid[i + 1][j] >= grid[i][j + 1]) i++;
    else j++;
  }
  const words: Word[] = [];
  for (let j = 0; j < m; j++) {
    const hit = match[j];
    if (hit) {
      words.push({ ...hit, t: ` ${tokens[j]}` });
      continue;
    }
    let k = j;
    while (k < m && !match[k]) k++;
    const from = words.length ? words[words.length - 1].e : cue.start;
    const to = Math.max(from + 0.02, k < m ? match[k]!.s : cue.end);
    const span = tokens.slice(j, k);
    const chars = span.reduce((a, t) => a + t.length + 1, 0);
    let at = from;
    for (const t of span) {
      const step = ((to - from) * (t.length + 1)) / chars;
      words.push({ t: ` ${t}`, s: at, e: at + step });
      at += step;
    }
    j = k - 1;
  }
  return { ...cue, text, words };
}

export function splitCue(cue: Cue, at: number): [Cue, Cue] | null {
  const left = cue.text.slice(0, at).trim();
  const right = cue.text.slice(at).trim();
  if (!left || !right) return null;
  const count = left.split(/\s+/).length;
  const timed = retime(cue, `${left} ${right}`).words;
  const a = timed.slice(0, count);
  const b = timed.slice(count);
  let mid = b.length ? b[0].s : cue.start + ((cue.end - cue.start) * left.length) / cue.text.length;
  mid = Math.min(Math.max(mid, cue.start + 0.1), cue.end - 0.1);
  return [
    { id: cue.id, start: cue.start, end: mid, text: left, words: a },
    { id: cueId(), start: mid, end: cue.end, text: right, words: b },
  ];
}

export function mergeCues(a: Cue, b: Cue): Cue {
  return {
    id: a.id,
    start: a.start,
    end: Math.max(a.end, b.end),
    text: `${a.text.trim()} ${b.text.trim()}`.replace(/\s+/g, ' ').trim(),
    words: [...a.words, ...b.words],
  };
}

/** Index of the caption showing at a moment, or -1. */
export function cueAt(cues: Cue[], time: number): number {
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (time < cues[mid].start) hi = mid - 1;
    else if (time >= cues[mid].end) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** Characters per second. Past about 20, most people can't keep up. */
export const readingSpeed = (c: Cue) => c.text.replace(/\s+/g, ' ').length / Math.max(0.1, c.end - c.start);

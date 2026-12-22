import type { Cue } from '../engine/cues';

/** Finished work is kept in this browser, so a closed tab doesn't lose it. The media file itself is never stored. */
export type Saved = { cues: Cue[]; language: string; shape: string; look: string; at: number };

const PREFIX = 'hearsage:work:';
const KEEP = 6;
const key = (f: File) => `${PREFIX}${f.name}:${f.size}`;

export function load(file: File): Saved | null {
  try {
    const raw = localStorage.getItem(key(file));
    const data = raw ? (JSON.parse(raw) as Saved) : null;
    return data?.cues?.length ? data : null;
  } catch {
    return null;
  }
}

export function save(file: File, work: Saved) {
  try {
    const round = (n: number) => Math.round(n * 1000) / 1000;
    const cues = work.cues.map((c) => ({ ...c, start: round(c.start), end: round(c.end), words: c.words.map((w) => ({ t: w.t, s: round(w.s), e: round(w.e) })) }));
    const mine = Object.keys(localStorage).filter((k) => k.startsWith(PREFIX) && k !== key(file));
    if (mine.length >= KEEP) {
      const age = (k: string) => (JSON.parse(localStorage.getItem(k) || '{}') as Partial<Saved>).at ?? 0;
      mine.sort((a, b) => age(a) - age(b));
      mine.slice(0, mine.length - KEEP + 1).forEach((k) => localStorage.removeItem(k));
    }
    localStorage.setItem(key(file), JSON.stringify({ ...work, cues }));
  } catch {
    // Storage can be full or switched off. The open tab still has everything.
  }
}

export function clearSaved() {
  try {
    Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).forEach((k) => localStorage.removeItem(k));
  } catch {
    /* nothing stored */
  }
}

import { useCallback, useReducer } from 'react';
import type { Cue } from '../engine/cues';

type State = { past: Cue[][]; now: Cue[]; future: Cue[][]; tag: string | null };
type Action =
  | { do: 'set'; cues: Cue[]; tag?: string }
  | { do: 'reset'; cues: Cue[] }
  | { do: 'undo' }
  | { do: 'redo' };

function step(s: State, a: Action): State {
  switch (a.do) {
    case 'reset':
      return { past: [], now: a.cues, future: [], tag: null };
    case 'set': {
      if (a.cues === s.now) return s;
      // Typing in one caption, or dragging one edge, undoes in one go.
      const same = a.tag && a.tag === s.tag;
      return { past: same ? s.past : [...s.past.slice(-99), s.now], now: a.cues, future: [], tag: a.tag ?? null };
    }
    case 'undo':
      if (!s.past.length) return s;
      return { past: s.past.slice(0, -1), now: s.past[s.past.length - 1], future: [s.now, ...s.future], tag: null };
    case 'redo':
      if (!s.future.length) return s;
      return { past: [...s.past, s.now], now: s.future[0], future: s.future.slice(1), tag: null };
  }
}

export function useHistory() {
  const [s, act] = useReducer(step, { past: [], now: [], future: [], tag: null });
  return {
    cues: s.now,
    canUndo: s.past.length > 0,
    canRedo: s.future.length > 0,
    set: useCallback((cues: Cue[], tag?: string) => act({ do: 'set', cues, tag }), []),
    reset: useCallback((cues: Cue[]) => act({ do: 'reset', cues }), []),
    undo: useCallback(() => act({ do: 'undo' }), []),
    redo: useCallback(() => act({ do: 'redo' }), []),
  };
}

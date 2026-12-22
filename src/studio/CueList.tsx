import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { readingSpeed, type Cue } from '../engine/cues';
import { clock, parseClock } from '../engine/formats';

export type CueActions = {
  seek: (i: number) => void;
  text: (i: number, text: string) => void;
  time: (i: number, edge: 'start' | 'end', value: number) => void;
  split: (i: number, at: number) => void;
  merge: (i: number) => void;
  remove: (i: number) => void;
  insert: (i: number) => void;
};

function TimeField({ value, label, onSet }: { value: number; label: string; onSet: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const v = draft === null ? null : parseClock(draft);
    if (v !== null) onSet(v);
    setDraft(null);
  };
  return (
    <input
      className="time mono"
      aria-label={label}
      inputMode="decimal"
      value={draft ?? clock(value)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          setDraft(null);
          onSet(value + (e.key === 'ArrowUp' ? 0.1 : -0.1));
        }
      }}
    />
  );
}

const Row = memo(function Row({ cue, index, on, last, act }: { cue: Cue; index: number; on: boolean; last: boolean; act: CueActions }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const caret = useRef(0);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el || CSS.supports('field-sizing', 'content')) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [cue.text]);
  const fast = readingSpeed(cue) > 21;
  const n = index + 1;
  const splitHere = () => {
    const at = caret.current > 0 && caret.current < cue.text.length ? caret.current : cue.text.indexOf(' ', cue.text.length / 2 - 1);
    if (at > 0) act.split(index, at);
  };
  return (
    <li className="cue" data-on={on || undefined} data-index={index}>
      <button className="num mono" onClick={() => act.seek(index)} aria-label={`Play from caption ${n}`}>{n}</button>
      <div className="times">
        <TimeField value={cue.start} label={`Caption ${n} starts`} onSet={(v) => act.time(index, 'start', v)} />
        <TimeField value={cue.end} label={`Caption ${n} ends`} onSet={(v) => act.time(index, 'end', v)} />
      </div>
      <div className="words">
        <textarea
          ref={area}
          rows={1}
          value={cue.text}
          aria-label={`Caption ${n}`}
          spellCheck
          onFocus={() => act.seek(index)}
          onSelect={(e) => (caret.current = e.currentTarget.selectionStart)}
          onChange={(e) => act.text(index, e.target.value)}
          onKeyDown={(e) => {
            const el = e.currentTarget;
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              act.split(index, el.selectionStart);
            }
            if (e.key === 'Backspace' && index > 0 && el.selectionStart === 0 && el.selectionEnd === 0) {
              e.preventDefault();
              act.merge(index - 1);
            }
          }}
        />
        {fast && <p className="fast">Goes by fast. Give it more time or split it.</p>}
        <div className="tools">
          <button onMouseDown={(e) => e.preventDefault()} onClick={splitHere}>Split</button>
          {!last && <button onClick={() => act.merge(index)}>Join next</button>}
          <button onClick={() => act.insert(index)}>Add after</button>
          <button onClick={() => act.remove(index)}>Delete</button>
        </div>
      </div>
    </li>
  );
});

export function CueList({ cues, active, act, follow }: { cues: Cue[]; active: number; act: CueActions; follow: boolean }) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!follow || active < 0) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    const pane = list.current?.parentElement;
    if (!row || !pane || pane.contains(document.activeElement)) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    pane.scrollTo({ top: row.offsetTop - pane.clientHeight / 3, behavior: calm ? 'auto' : 'smooth' });
  }, [active, follow]);
  return (
    <ol className="cues" ref={list}>
      {cues.map((c, i) => <Row key={c.id} cue={c} index={i} on={i === active} last={i === cues.length - 1} act={act} />)}
    </ol>
  );
}

import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { MIN_CUE, type Cue } from '../engine/cues';
import { PEAKS_PER_SECOND } from '../engine/protocol';

const ZOOMS = [12, 24, 48, 96, 180];

/** The sound with a block per caption. Drag an edge to retime it, drag the sound to move along. */
export function Timeline({ cues, peaks, duration, media, active, onRetime, onPick }: {
  cues: Cue[];
  peaks: Uint8Array | null;
  duration: number;
  media: RefObject<HTMLVideoElement | null>;
  active: number;
  onRetime: (index: number, start: number, end: number, tag: string) => void;
  onPick: (index: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(2);
  const [from, setFrom] = useState(0);
  const [width, setWidth] = useState(600);
  // A short clip fills the width instead of leaving empty track after it.
  const per = Math.max(ZOOMS[zoom], duration ? width / duration : 0);
  const span = width / per;
  const hold = useRef(false);
  const view = useRef({ from, span, per });
  view.current = { from, span, per };

  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    watch.observe(box.current!);
    return () => watch.disconnect();
  }, []);

  // Follow the playhead, turning the page when it nears the edge.
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const v = media.current;
      if (!v || !head.current) return;
      const { from, span, per } = view.current;
      const t = v.currentTime;
      head.current.style.transform = `translateX(${(t - from) * per}px)`;
      if (!hold.current && (t < from || t > from + span * 0.92)) setFrom(Math.max(0, Math.min(t - span * 0.1, Math.max(0, duration - span * 0.6))));
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [media, duration]);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ratio = Math.min(2, devicePixelRatio || 1);
    const h = c.clientHeight;
    c.width = width * ratio;
    c.height = h * ratio;
    const ctx = c.getContext('2d')!;
    ctx.scale(ratio, ratio);
    ctx.clearRect(0, 0, width, h);
    if (!peaks) return;
    ctx.fillStyle = getComputedStyle(c).color;
    for (let x = 0; x < width; x += 3) {
      const a = Math.floor((from + x / per) * PEAKS_PER_SECOND);
      const b = Math.max(a + 1, Math.floor((from + (x + 3) / per) * PEAKS_PER_SECOND));
      let top = 0;
      for (let i = a; i < b && i < peaks.length; i++) if (peaks[i] > top) top = peaks[i];
      const tall = Math.max(1, (top / 255) * h * 0.92);
      ctx.fillRect(x, (h - tall) / 2, 2, tall);
    }
  }, [peaks, from, per, width]);

  const pan = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button || (e.target as HTMLElement).closest('.block')) return;
    const x0 = e.clientX;
    const from0 = from;
    const left = box.current!.getBoundingClientRect().left;
    let moved = false;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    hold.current = true;
    const move = (m: globalThis.PointerEvent) => {
      if (Math.abs(m.clientX - x0) > 4) moved = true;
      if (moved) setFrom(Math.max(0, Math.min(duration - span * 0.3, from0 - (m.clientX - x0) / per)));
    };
    const up = (u: globalThis.PointerEvent) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (!moved && u.type === 'pointerup' && media.current) media.current.currentTime = Math.max(0, Math.min(duration, from0 + (x0 - left) / per));
      setTimeout(() => (hold.current = false), moved ? 1500 : 0);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const drag = (e: PointerEvent, i: number, edge: 'start' | 'end') => {
    e.preventDefault();
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    hold.current = true;
    const x0 = e.clientX;
    const cue = cues[i];
    const low = cues[i - 1]?.end ?? 0;
    const high = cues[i + 1]?.start ?? duration;
    const tag = `drag-${cue.id}-${edge}-${Date.now()}`;
    const move = (m: globalThis.PointerEvent) => {
      const d = (m.clientX - x0) / per;
      if (edge === 'start') onRetime(i, Math.max(low, Math.min(cue.end - MIN_CUE, cue.start + d)), cue.end, tag);
      else onRetime(i, cue.start, Math.min(high, Math.max(cue.start + MIN_CUE, cue.end + d)), tag);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      hold.current = false;
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const step = per >= 96 ? 1 : per >= 48 ? 2 : per >= 24 ? 5 : 10;
  const ticks = [];
  for (let t = Math.ceil(from / step) * step; t < from + span; t += step) ticks.push(t);

  return (
    <div className="timeline">
      <div className="track" ref={box} onPointerDown={pan}>
        <div className="ticks mono" aria-hidden="true">
          {ticks.map((t) => <span key={t} style={{ left: (t - from) * per }}>{Math.floor(t / 60)}:{String(t % 60).padStart(2, '0')}</span>)}
        </div>
        <canvas ref={canvas} aria-hidden="true" />
        <div className="blocks">
          {cues.map((c, i) =>
            c.end < from || c.start > from + span ? null : (
              <div key={c.id} className="block" data-on={i === active || undefined} style={{ left: (c.start - from) * per, width: Math.max(3, (c.end - c.start) * per - 1) }}
                onPointerDown={(e) => { e.stopPropagation(); onPick(i); }}>
                <i onPointerDown={(e) => drag(e, i, 'start')} />
                <span>{c.text}</span>
                <i onPointerDown={(e) => drag(e, i, 'end')} />
              </div>
            ),
          )}
        </div>
        <div className="playhead" ref={head} aria-hidden="true" />
      </div>
      <div className="zoom">
        <button aria-label="Show more time" disabled={zoom === 0 || per > ZOOMS[zoom]} onClick={() => setZoom(zoom - 1)}>−</button>
        <button aria-label="Show less time" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(ZOOMS.findIndex((z, i) => z > per || i === ZOOMS.length - 1))}>+</button>
      </div>
    </div>
  );
}

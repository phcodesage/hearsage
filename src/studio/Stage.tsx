import { useEffect, useRef, type RefObject } from 'react';
import { cueAt, type Cue } from '../engine/cues';
import { drawCaption } from '../engine/draw';
import { clock } from '../engine/formats';
import type { Look } from '../engine/look';
import { PEAKS_PER_SECOND } from '../engine/protocol';
import { hareSvg } from '../landing/hare';

export function Stage({ url, kind, media, cues, look, line, peaks, duration, playing, onKind }: {
  url: string;
  kind: 'video' | 'audio';
  media: RefObject<HTMLVideoElement | null>;
  cues: Cue[];
  look: Look;
  line: number;
  peaks: Uint8Array | null;
  duration: number;
  playing: boolean;
  onKind: (k: 'video' | 'audio' | 'broken') => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const hare = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const live = useRef({ cues, look, line, peaks });
  live.current = { cues, look, line, peaks };

  useEffect(() => {
    let frame = 0;
    const paint = () => {
      frame = requestAnimationFrame(paint);
      const c = canvas.current;
      const v = media.current;
      if (!c || !v) return;
      const now = v.currentTime;
      const { cues, look, line, peaks } = live.current;
      const box = c.parentElement!.getBoundingClientRect();
      const ratio = Math.min(2, devicePixelRatio || 1);
      let w = box.width;
      let h = box.height;
      if (kind === 'video' && v.videoWidth) {
        const scale = Math.min(w / v.videoWidth, h / v.videoHeight);
        w = v.videoWidth * scale;
        h = v.videoHeight * scale;
      }
      const pw = Math.round(w * ratio);
      const ph = Math.round(h * ratio);
      if (c.width !== pw || c.height !== ph) {
        c.width = pw;
        c.height = ph;
        c.style.width = `${w}px`;
        c.style.height = `${h}px`;
      }
      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, pw, ph);
      const i = cueAt(cues, now);
      if (i >= 0) drawCaption(ctx, pw, ph, cues[i], now, look, line);
      if (hare.current && peaks) hare.current.style.setProperty('--level', String((peaks[Math.floor(now * PEAKS_PER_SECOND)] ?? 0) / 255));
      if (time.current) time.current.textContent = `${clock(now, false)} / ${clock(duration || v.duration || 0, false)}`;
    };
    paint();
    return () => cancelAnimationFrame(frame);
  }, [kind, media, duration]);

  const toggle = () => {
    const v = media.current;
    if (v) v.paused ? void v.play().catch(() => {}) : v.pause();
  };

  return (
    <div className="stage-wrap">
      <div className="stage" data-kind={kind} data-playing={playing || undefined}>
        {kind === 'audio' && <div className="stage-hare" ref={hare} dangerouslySetInnerHTML={{ __html: hareSvg }} />}
        <video
          ref={media}
          src={url}
          playsInline
          preload="auto"
          onClick={toggle}
          onLoadedMetadata={(e) => onKind(e.currentTarget.videoWidth ? 'video' : 'audio')}
          onError={() => onKind('broken')}
        />
        <canvas ref={canvas} aria-hidden="true" />
      </div>
      <div className="transport">
        <button className="play" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{playing ? <path d="M6 4h4v16H6zM14 4h4v16h-4z" /> : <path d="M7 4v16l13-8z" />}</svg>
        </button>
        <span className="mono" ref={time} />
        <label className="speed"><span className="sr">Playback speed</span>
          <select defaultValue="1" onChange={(e) => media.current && (media.current.playbackRate = Number(e.target.value))}>
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => <option key={r} value={r}>{r}×</option>)}
          </select>
        </label>
      </div>
    </div>
  );
}

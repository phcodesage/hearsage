import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { failText, listen } from '../engine/client';
import { cueAt, cueId, groupWords, mergeCues, MIN_CUE, retime, SHAPES, splitCue, type Cue, type Word } from '../engine/cues';
import { parseCaptions } from '../engine/formats';
import { LOOKS, type Look } from '../engine/look';
import type { FailCode } from '../engine/protocol';
import { hareSvg } from '../landing/hare';
import { CueList, type CueActions } from './CueList';
import { Export } from './Export';
import { languageName } from './languages';
import { load, save, type Saved } from './saved';
import { Setup, type Choice } from './Setup';
import { Stage } from './Stage';
import { Timeline } from './Timeline';
import { Transcript } from './Transcript';
import { useHistory } from './useHistory';
import './studio.css';

type Phase = 'setup' | 'listening' | 'editing' | 'silent' | 'failed';
type ShapeId = keyof typeof SHAPES;
type Progress = { step: 'open' | 'fetch' | 'scan' | 'write'; done: number; loaded: number; total: number; ready: boolean };

const isPhone = () => matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;

export function Studio({ file, instant, onLeave, onFile }: {
  file: File;
  /** Skip the questions, for the sample clip. */
  instant?: Partial<Choice>;
  onLeave: () => void;
  onFile: (f: File) => void;
}) {
  const [phase, setPhase] = useState<Phase>('setup');
  const [choice, setChoice] = useState<Choice>(() => ({ model: isPhone() ? 'quick' : 'careful', language: 'auto', toEnglish: false, ...instant }));
  const [saved, setSaved] = useState<Saved | null>(() => load(file));
  const [progress, setProgress] = useState<Progress>({ step: 'open', done: 0, loaded: 0, total: 1, ready: false });
  const [partial, setPartial] = useState('');
  const [language, setLanguage] = useState('');
  const [fail, setFail] = useState<FailCode>('crashed');
  const [peaks, setPeaks] = useState<Uint8Array | null>(null);
  const [duration, setDuration] = useState(0);
  const [kind, setKind] = useState<'video' | 'audio' | 'broken'>(() => (file.type.startsWith('audio') ? 'audio' : 'video'));
  const [playing, setPlaying] = useState(false);
  const [active, setActive] = useState(-1);
  const [shape, setShape] = useState<ShapeId>('standard');
  const [look, setLook] = useState<Look>(LOOKS[0]);
  const [panel, setPanel] = useState<'captions' | 'transcript' | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: boolean } | null>(null);
  const history = useHistory();
  const { cues } = history;
  const media = useRef<HTMLVideoElement>(null);
  const words = useRef<Word[]>([]);
  const stop = useRef<() => void>(() => {});
  const url = useMemo(() => URL.createObjectURL(file), [file]);
  const line = SHAPES[shape].line;
  const shaped = useRef({ id: shape, chosen: false });
  shaped.current.id = shape;
  const seen = (k: 'video' | 'audio' | 'broken') => {
    setKind(k);
    // Upright video is nearly always a reel, where short captions read best.
    const v = media.current;
    if (k === 'video' && v && v.videoHeight > v.videoWidth && !shaped.current.chosen && !words.current.length) setShape('short');
  };
  const length = duration || media.current?.duration || 0;

  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  useEffect(() => () => stop.current(), []);

  const say = useCallback((text: string, undo = false) => {
    setToast({ text, undo });
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  /* ------------------------------------------------------- listening */

  const start = (listenAnyway = false) => {
    words.current = [];
    history.reset([]);
    setPartial('');
    setLanguage(choice.language === 'auto' ? '' : choice.language);
    setProgress({ step: 'open', done: 0, loaded: 0, total: 1, ready: false });
    setPhase('listening');
    let total = 0;
    stop.current = listen({ file, ...choice, listenAnyway }, (m) => {
      switch (m.type) {
        case 'decode':
          return setProgress((p) => ({ ...p, step: 'open', done: m.done }));
        case 'sound':
          setPeaks(m.peaks);
          setDuration((total = m.duration));
          return setProgress((p) => ({ ...p, step: p.ready ? 'scan' : 'fetch', done: 0 }));
        case 'model':
          return setProgress((p) => ({ ...p, loaded: m.loaded, total: m.total, ready: m.ready, step: p.step === 'fetch' && m.ready ? 'write' : p.step }));
        case 'scan':
          return setProgress((p) => (p.ready ? { ...p, step: m.done < 1 ? 'scan' : 'write', done: m.done < 1 ? m.done : 0 } : p));
        case 'language':
          return setLanguage(m.code);
        case 'partial':
          setProgress((p) => (p.step === 'write' ? p : { ...p, step: 'write', done: 0 }));
          return setPartial(m.text);
        case 'words':
          words.current.push(...m.words);
          setPartial('');
          history.reset(groupWords(words.current, SHAPES[shaped.current.id], total));
          return setProgress((p) => ({ ...p, step: 'write', done: m.done }));
        case 'done':
          return setPhase(words.current.length ? 'editing' : 'silent');
        case 'fail':
          console.error(m.detail);
          setFail(m.code);
          return setPhase('failed');
      }
    });
  };

  useEffect(() => {
    if (instant) start();
    // The sample starts itself once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cancel = () => {
    stop.current();
    if (words.current.length) {
      setPhase('editing');
      say('Stopped. The captions so far are here.');
    } else if (instant) onLeave();
    else setPhase('setup');
  };

  const resume = () => {
    if (!saved) return;
    history.reset(saved.cues);
    words.current = saved.cues.flatMap((c) => c.words);
    setLanguage(saved.language);
    shaped.current.chosen = true;
    if (saved.shape in SHAPES) setShape(saved.shape as ShapeId);
    setLook(LOOKS.find((l) => l.id === saved.look) ?? LOOKS[0]);
    setPhase('editing');
  };

  /* --------------------------------------------------------- editing */

  useEffect(() => {
    if (phase !== 'editing' || !cues.length) return;
    const t = setTimeout(() => save(file, { cues, language, shape, look: look.id, at: Date.now() }), 500);
    return () => clearTimeout(t);
  }, [phase, cues, language, shape, look, file]);

  useEffect(() => {
    const v = media.current;
    if (!v) return;
    const sync = () => setActive(cueAt(cues, v.currentTime));
    const on = () => setPlaying(!v.paused);
    sync();
    v.addEventListener('timeupdate', sync);
    v.addEventListener('seeked', sync);
    v.addEventListener('play', on);
    v.addEventListener('pause', on);
    return () => {
      v.removeEventListener('timeupdate', sync);
      v.removeEventListener('seeked', sync);
      v.removeEventListener('play', on);
      v.removeEventListener('pause', on);
    };
  }, [cues, phase]);

  const live = useRef({ cues, history, length });
  live.current = { cues, history, length };
  const act = useMemo<CueActions>(() => {
    const put = (next: Cue[], tag?: string) => live.current.history.set(next, tag);
    const swap = (i: number, ...with_: Cue[]) => live.current.cues.toSpliced(i, 1, ...with_);
    return {
      seek: (i) => {
        const v = media.current;
        const c = live.current.cues[i];
        if (v && c && (v.currentTime < c.start || v.currentTime >= c.end)) v.currentTime = c.start + 0.001;
      },
      text: (i, text) => put(swap(i, retime(live.current.cues[i], text)), `text-${live.current.cues[i].id}`),
      time: (i, edge, value) => {
        const { cues, length } = live.current;
        const c = cues[i];
        const low = cues[i - 1]?.end ?? 0;
        const high = cues[i + 1]?.start ?? (length || Infinity);
        if (edge === 'start') put(swap(i, { ...c, start: Math.max(low, Math.min(value, c.end - MIN_CUE)) }), `time-${c.id}`);
        else put(swap(i, { ...c, end: Math.min(high, Math.max(value, c.start + MIN_CUE)) }), `time-${c.id}`);
      },
      split: (i, at) => {
        const two = splitCue(live.current.cues[i], at);
        if (!two) return;
        put(swap(i, ...two));
        requestAnimationFrame(() => {
          const el = document.querySelector<HTMLTextAreaElement>(`[data-index="${i + 1}"] textarea`);
          el?.focus();
          el?.setSelectionRange(0, 0);
        });
      },
      merge: (i) => {
        const { cues } = live.current;
        if (!cues[i + 1]) return;
        const at = cues[i].text.trim().length;
        put(cues.toSpliced(i, 2, mergeCues(cues[i], cues[i + 1])));
        requestAnimationFrame(() => {
          const el = document.querySelector<HTMLTextAreaElement>(`[data-index="${i}"] textarea`);
          el?.focus();
          el?.setSelectionRange(at, at);
        });
      },
      remove: (i) => {
        put(live.current.cues.toSpliced(i, 1));
        say('Caption deleted.', true);
      },
      insert: (i) => {
        const { cues, length } = live.current;
        const c = cues[i];
        const next = cues[i + 1]?.start ?? Math.max(length, c.end + 2);
        let start = c.end;
        let end = Math.min(next, start + 2);
        let base = cues;
        if (end - start < 0.5) {
          // No gap to use, so borrow the tail of this caption.
          start = c.start + (c.end - c.start) * 0.7;
          end = c.end;
          base = swap(i, { ...c, end: start });
        }
        put(base.toSpliced(i + 1, 0, { id: cueId(), start, end, text: '', words: [] }));
        requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(`[data-index="${i + 1}"] textarea`)?.focus());
      },
    };
  }, [say]);

  const reshape = (next: ShapeId) => {
    shaped.current.chosen = true;
    setShape(next);
    const all = cues.flatMap((c) => c.words);
    if (!all.length) return;
    history.set(groupWords(all, SHAPES[next], length || Infinity));
    say('Captions regrouped.', true);
  };

  useEffect(() => {
    if (phase !== 'editing') return;
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).matches('input, textarea, select');
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.shiftKey ? history.redo() : history.undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        history.redo();
      } else if ((e.key === ' ' && !typing && !(e.target as HTMLElement).matches('button, dialog *')) || (e.key === ' ' && mod)) {
        e.preventDefault();
        const v = media.current;
        if (v) v.paused ? void v.play() : v.pause();
      } else if (!typing && media.current && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        media.current.currentTime += e.key === 'ArrowLeft' ? -2 : 2;
      }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [phase, history]);

  const openCaptions = async (f: File) => {
    const next = parseCaptions(await f.text());
    if (!next.length) return say('No captions found in that file. SRT and VTT files work here.');
    history.set(next);
    say(`${next.length} captions opened from ${f.name}.`, true);
  };

  /* ------------------------------------------------------------ view */

  const share = progress.step === 'fetch' ? (progress.total ? progress.loaded / progress.total : 0) : progress.done;
  const words_ = {
    open: 'Opening your file',
    fetch: progress.total ? `Getting the listener, ${Math.round(progress.loaded / 1e6)} of ${Math.round(progress.total / 1e6)} MB` : 'Getting the listener',
    scan: 'Finding the speech',
    write: language ? `Writing down the ${languageName(language)}` : 'Listening',
  }[progress.step];

  const showMedia = phase === 'editing' || phase === 'listening';
  return (
    <div className="studio" data-phase={phase}>
      <header className="bar">
        <button className="home" onClick={onLeave} aria-label="Hearsage home"><span dangerouslySetInnerHTML={{ __html: hareSvg }} /><b>Hearsage</b></button>
        {phase !== 'setup' && <span className="bar-file">{file.name}</span>}
        {phase === 'editing' && (
          <div className="bar-tools">
            <button onClick={history.undo} disabled={!history.canUndo} aria-label="Undo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6 4 11l5 5M4 11h10a6 6 0 0 1 0 12h-3" transform="translate(0 -3)" /></svg></button>
            <button onClick={history.redo} disabled={!history.canRedo} aria-label="Redo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6 5 5-5 5M20 11H10a6 6 0 0 0 0 12h3" transform="translate(0 -3)" /></svg></button>
            <button className="btn quiet" disabled={!cues.length} onClick={() => setPanel('transcript')}>Transcript</button>
            <button className="btn" disabled={!cues.length} onClick={() => setPanel('captions')} aria-label="Get captions"><span className="wide">Get</span><span className="cap">captions</span></button>
          </div>
        )}
      </header>

      {phase === 'setup' && (
        <main className="center">
          <Setup file={file} choice={choice} onChoice={setChoice} onStart={() => start()} saved={saved}
            onResume={resume} onOther={onLeave} />
        </main>
      )}

      {(phase === 'silent' || phase === 'failed') && (
        <main className="center">
          <div className="trouble">
            <div className="droop" dangerouslySetInnerHTML={{ __html: hareSvg }} />
            {phase === 'silent' ? (
              <>
                <h1>No speech in this one</h1>
                <p>The ears went up and heard nothing they could write down. If someone is singing or very quiet, make it listen to everything.</p>
                <div className="row"><button className="btn" onClick={() => start(true)}>Listen to all of it</button><button className="btn quiet" onClick={onLeave}>Pick another file</button></div>
              </>
            ) : (
              <>
                <h1>{failText[fail].title}</h1>
                <p>{failText[fail].fix}</p>
                <div className="row">
                  {fail !== 'no-audio' && fail !== 'cant-read' && <button className="btn" onClick={() => setPhase('setup')}>Try again</button>}
                  <button className="btn quiet" onClick={onLeave}>Pick another file</button>
                </div>
              </>
            )}
          </div>
        </main>
      )}

      {showMedia && (
        <main className="desk">
          <section className="left" aria-label="Player">
            <Stage url={url} kind={kind === 'video' ? 'video' : 'audio'} media={media} cues={cues} look={look} line={line} peaks={peaks}
              duration={length} playing={playing} onKind={seen} />
            {kind === 'broken' && <p className="fine pad">This browser can’t play this file, but the captions and downloads still work.</p>}
            {phase === 'editing' && (
              <div className="styling">
                <div role="radiogroup" aria-label="Look" className="seg looks">
                  {LOOKS.map((l) => (
                    <button key={l.id} role="radio" aria-checked={l.id === look.id} onClick={() => setLook({ ...l, place: look.place === LOOKS.find((x) => x.id === look.id)!.place ? l.place : look.place })}>
                      <i style={{ color: l.active ?? l.ink, background: l.box ?? '#4B5F4C', textTransform: l.upper ? 'uppercase' : 'none', textShadow: l.box ? 'none' : '0 0 2px #0B110D, 0 1px 2px #0B110D' }}>Aa</i>{l.name}
                    </button>
                  ))}
                </div>
                <label>Place
                  <select value={look.place} onChange={(e) => setLook({ ...look, place: e.target.value as Look['place'] })}>
                    <option value="bottom">Bottom</option><option value="middle">Middle</option><option value="top">Top</option>
                  </select>
                </label>
                <label>Length
                  <select value={shape} onChange={(e) => reshape(e.target.value as ShapeId)}>
                    <option value="short">Short, for reels</option><option value="standard">Standard</option><option value="long">Long</option>
                  </select>
                </label>
              </div>
            )}
          </section>

          <section className="right" aria-label="Captions">
            {phase === 'listening' && (
              <div className="listening" role="status">
                <p><b>{words_}</b>{progress.step !== 'open' || share > 0 ? ` ${progress.step === 'fetch' ? '' : `${Math.round(share * 100)}%`}` : ''}</p>
                <progress max={1} value={share || undefined} aria-label={words_} />
                {progress.step === 'fetch' && <p className="fine">This happens once. After that it’s saved on this device.</p>}
                <button className="btn quiet" onClick={cancel}>{words.current.length ? 'Stop and keep these' : 'Cancel'}</button>
              </div>
            )}
            <div className="cue-pane" inert={phase === 'listening'}>
              <CueList cues={cues} active={active} act={act} follow={playing} />
              {partial && <p className="partial">{partial}</p>}
              {phase === 'editing' && !cues.length && <p className="fine pad">No captions left. Undo brings them back.</p>}
              {phase === 'editing' && (
                <div className="list-foot">
                  <label className="link">Open an SRT or VTT instead<input type="file" accept=".srt,.vtt" className="sr" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void openCaptions(f); }} /></label>
                  <button className="link" onClick={() => { media.current?.pause(); setSaved(load(file)); setPhase('setup'); }}>Listen again</button>
                  <label className="link">Caption another file<input type="file" accept="audio/*,video/*,.mkv" className="sr" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }} /></label>
                </div>
              )}
            </div>
          </section>

          <section className="bottom" aria-label="Timeline">
            <Timeline cues={cues} peaks={peaks} duration={length} media={media} active={active} onPick={act.seek}
              onRetime={(i, start, end, tag) => phase === 'editing' && history.set(cues.toSpliced(i, 1, { ...cues[i], start, end }), tag)} />
          </section>
        </main>
      )}

      {toast && (
        <div className="toast" role="status">{toast.text}{toast.undo && <button onClick={() => { history.undo(); setToast(null); }}>Undo</button>}</div>
      )}
      {panel === 'captions' && (
        <Export file={file} cues={cues} look={look} line={line} language={language} isVideo={kind === 'video'}
          size={media.current?.videoWidth ? { w: media.current.videoWidth, h: media.current.videoHeight } : undefined} onClose={() => setPanel((p) => (p === 'captions' ? null : p))} onTranscript={() => setPanel('transcript')} />
      )}
      {panel === 'transcript' && <Transcript name={file.name.replace(/\.[^.]+$/, '') || 'Transcript'} cues={cues} language={language} onClose={() => setPanel(null)} />}
    </div>
  );
}

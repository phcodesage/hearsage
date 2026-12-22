import { useEffect, useRef, useState } from 'react';
import { burn, canBurn } from '../engine/burn';
import type { Cue } from '../engine/cues';
import { FORMATS, render, type Format } from '../engine/formats';
import type { Look } from '../engine/look';

export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

export function Export({ file, cues, look, line, language, isVideo, size, onClose }: {
  file: File;
  cues: Cue[];
  look: Look;
  line: number;
  language: string;
  isVideo: boolean;
  size?: { w: number; h: number };
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stop = useRef<AbortController | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [copied, setCopied] = useState(false);
  const base = file.name.replace(/\.[^.]+$/, '') || 'captions';

  useEffect(() => {
    dialog.current!.showModal();
    return () => stop.current?.abort();
  }, []);

  const make = (f: Format) => render(f, cues, { line, look, size, language });
  const get = (f: (typeof FORMATS)[number]) => {
    saveBlob(new Blob([make(f.id)], { type: `${f.mime};charset=utf-8` }), `${base}.${f.id}`);
    setNote(`${base}.${f.id} is in your downloads.`);
  };
  const copy = async () => {
    await navigator.clipboard.writeText(make('txt'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  const paint = async () => {
    stop.current = new AbortController();
    setNote('');
    setProgress(0);
    try {
      const { blob, ext } = await burn(file, cues, look, line, setProgress, stop.current.signal);
      saveBlob(blob, `${base}-captioned.${ext}`);
      setNote(`${base}-captioned.${ext} is in your downloads.`);
    } catch (e) {
      if (!stop.current.signal.aborted) {
        console.error(e);
        setNote('This browser couldn’t write that video. Download the SRT and add it in your video editor, or try Chrome on a computer.');
      }
    }
    setProgress(null);
  };

  return (
    <dialog ref={dialog} className="export" onClose={onClose} onClick={(e) => e.target === dialog.current && progress === null && dialog.current?.close()}>
      <div className="export-body">
        <header>
          <h2>Get your captions</h2>
          <button className="close" aria-label="Close" onClick={() => dialog.current?.close()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg></button>
        </header>
        <ul className="formats">
          {FORMATS.map((f) => (
            <li key={f.id}>
              <button onClick={() => get(f)}><b className="mono">.{f.id}</b><span>{f.use}</span><em>Download</em></button>
            </li>
          ))}
        </ul>
        <div className="export-more">
          <button className="btn quiet" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy the words'}</button>
          {isVideo && canBurn() && progress === null && <button className="btn" onClick={() => void paint()}>Download the captioned video</button>}
        </div>
        {progress !== null && (
          <div className="burning">
            <progress max={1} value={progress} aria-label="Writing the video" />
            <p>Writing the video, {Math.round(progress * 100)}%. Keep this tab open. <button className="link" onClick={() => { stop.current?.abort(); setProgress(null); }}>Stop</button></p>
          </div>
        )}
        <p className="fine" role="status">{note}</p>
      </div>
    </dialog>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Cue } from '../engine/cues';
import { canLink, LINK_LIMIT, paragraphsFrom, toLink, toText, type Transcript as Words } from '../engine/transcript';
import { canShare, layOut, printTranscript, saveTranscript, shareTranscript } from '../paper';

export function Transcript({ name, cues, language, onClose }: { name: string; cues: Cue[]; language: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState(name);
  const [times, setTimes] = useState(false);
  const [note, setNote] = useState('');
  const [link, setLink] = useState('');
  const [shown, setShown] = useState(false);
  const paragraphs = useMemo(() => paragraphsFrom(cues), [cues]);
  const t = useMemo<Words>(() => ({ title: title.trim() || name, language, paragraphs }), [title, name, language, paragraphs]);

  useEffect(() => dialog.current!.showModal(), []);
  useEffect(() => layOut(page.current!, t, times), [t, times]);
  // Made ahead of the press, because some browsers only let a page copy during one.
  useEffect(() => {
    let current = true;
    setShown(false);
    if (canLink()) void toLink(t, location.origin).then((l) => current && setLink(l));
    return () => void (current = false);
  }, [t]);

  // On a phone the answer to a press can land below the edge.
  useEffect(() => {
    if (note) foot.current!.scrollIntoView({ block: 'nearest' });
  }, [note, shown]);

  const copy = async (text: string, said: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNote(said);
      return true;
    } catch {
      setNote('This browser wouldn’t copy that. Select the words and copy them yourself.');
      return false;
    }
  };
  const copyLink = async () => {
    if (link.length > LINK_LIMIT) return setNote('This one is too long for a link. Send the text or Word file instead.');
    const ok = await copy(link, link.length > 4000 ? 'Link copied. It’s a long one, so if a chat app cuts it off, send the file instead.' : 'Link copied.');
    if (!ok) setNote('Copy the link below.');
    setShown(true);
  };
  const download = (as: 'txt' | 'docx') => setNote(`${saveTranscript(t, times, as)} is in your downloads.`);

  return (
    <dialog ref={dialog} className="export transcript" aria-labelledby="transcript-title" onClose={onClose} onClick={(e) => e.target === dialog.current && dialog.current?.close()}>
      <div className="export-body">
        <header>
          <h2 id="transcript-title">Transcript</h2>
          <button className="close" aria-label="Close" onClick={() => dialog.current?.close()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg></button>
        </header>
        <div className="transcript-set">
          <label><span>Title</span><input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></label>
          <label className="check"><input type="checkbox" checked={times} onChange={(e) => setTimes(e.target.checked)} />Show times</label>
        </div>
        <div className="transcript-page" ref={page} tabIndex={0} role="region" aria-label="The transcript" />
        <div className="transcript-acts">
          <div>
            <h3>Download</h3>
            <button className="btn" onClick={() => download('docx')}>Word</button>
            <button className="btn" onClick={() => download('txt')}>Text</button>
            <button className="btn quiet" onClick={() => printTranscript(t, times)}>Print or PDF</button>
          </div>
          <div>
            <h3>Share</h3>
            {canShare() && <button className="btn" onClick={() => void shareTranscript(t, times).then((ok) => ok || setNote('Sharing didn’t open here. Copy the text or the link instead.'))}>Share</button>}
            {canLink() && <button className="btn" disabled={!link} onClick={() => void copyLink()}>Copy link</button>}
            <button className="btn quiet" onClick={() => void copy(toText(t, times).trim(), 'Text copied.')}>Copy text</button>
          </div>
        </div>
        <div ref={foot} className="transcript-foot">
          <p className="fine" role="status">{note}</p>
          {shown && (
            <div className="transcript-link">
              <input className="mono" readOnly value={link} aria-label="Link to this transcript" onFocus={(e) => e.target.select()} />
              <p className="fine">The words travel inside the link, so nothing is uploaded. Anyone who has it can read them, and it can’t be taken back. Edits you make later need a new link.</p>
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}

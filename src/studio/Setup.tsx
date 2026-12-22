import { useEffect, useState } from 'react';
import { savedModels } from '../engine/client';
import { findGpu } from '../engine/gpu';
import { MODELS, type ModelId } from '../engine/protocol';
import { LANGUAGES } from './languages';
import type { Saved } from './saved';

export type Choice = { model: ModelId; language: string; toEnglish: boolean; gpu: { half: boolean } | null };

const mb = (n: number) => `${Math.round(n / 1e6)} MB`;

export function Setup({ file, choice, onChoice, onStart, saved, onResume, onOther }: {
  file: File;
  choice: Choice;
  onChoice: (c: Choice) => void;
  onStart: () => void;
  saved: Saved | null;
  onResume: () => void;
  onOther: () => void;
}) {
  const [have, setHave] = useState<Set<ModelId>>(new Set());
  const [chip, setChip] = useState<{ half: boolean } | null>(null);
  useEffect(() => void savedModels(choice.gpu).then(setHave), [choice.gpu]);
  useEffect(() => void findGpu().then(setChip), []);
  const size = (id: ModelId) => (choice.gpu ? MODELS[id].gpuBytes[choice.gpu.half ? 'half' : 'full'] : MODELS[id].bytes);
  const pickLanguage = (language: string) => onChoice({ ...choice, language, model: language === 'tl' ? 'careful' : choice.model });

  return (
    <div className="setup">
      <div className="setup-file">
        <h1>{file.name}</h1>
        <p>{file.size > 1e6 ? mb(file.size) : `${Math.max(1, Math.round(file.size / 1000))} KB`} <button className="link" onClick={onOther}>Pick another file</button></p>
      </div>

      {saved && (
        <div className="resume">
          <p><b>You’ve captioned this file before.</b> {saved.cues.length} captions are saved in this browser.</p>
          <button className="btn" onClick={onResume}>Open them</button>
        </div>
      )}

      <fieldset>
        <legend>What’s spoken?</legend>
        <div className="pills">
          {[['auto', 'Work it out'], ['en', 'English'], ['tl', 'Filipino or Taglish']].map(([code, name]) => (
            <label key={code}><input type="radio" name="lang" checked={choice.language === code} onChange={() => pickLanguage(code)} /><span>{name}</span></label>
          ))}
          <label className="pill-select">
            <span className="sr">Another language</span>
            <select value={['auto', 'en', 'tl'].includes(choice.language) ? '' : choice.language} onChange={(e) => e.target.value && pickLanguage(e.target.value)}
              data-on={!['auto', 'en', 'tl'].includes(choice.language) || undefined}>
              <option value="">Another language</option>
              {LANGUAGES.slice(2).map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
            </select>
          </label>
        </div>
        {choice.language !== 'en' && (
          <label className="check"><input type="checkbox" checked={choice.toEnglish} onChange={(e) => onChoice({ ...choice, toEnglish: e.target.checked })} /> Write the captions in English</label>
        )}
      </fieldset>

      <fieldset>
        <legend>How should it listen?</legend>
        <div className="listeners">
          {(Object.keys(MODELS) as ModelId[]).map((id) => (
            <label key={id}>
              <input type="radio" name="model" checked={choice.model === id} onChange={() => onChoice({ ...choice, model: id })} />
              <span><b>{MODELS[id].name}</b><small>{MODELS[id].blurb}</small>
                <small className="mono">{have.has(id) ? 'Saved on this device' : `${mb(size(id))}, downloads once`}</small></span>
            </label>
          ))}
        </div>
        {chip && (
          <label className="check"><input type="checkbox" checked={!!choice.gpu} onChange={(e) => onChoice({ ...choice, gpu: e.target.checked ? chip : null })} /> Use the graphics chip. Good for long files, but new, and a bigger download.</label>
        )}
      </fieldset>

      <button className="btn go" onClick={onStart}>Write the captions</button>
      <p className="fine">Your file stays on this device. Only the listener is downloaded.</p>
    </div>
  );
}

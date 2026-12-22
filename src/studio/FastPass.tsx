import { useState, type FormEvent } from 'react';
import { buyPass, checkPass, describePass, forgetPass, PRICE, SELLING, type Pass } from './pass';

const trouble: Record<Exclude<Pass['state'], 'ready'>, string> = {
  used: 'This pass has no hours left.',
  ended: 'This pass has ended.',
  stopped: 'This pass was switched off, which happens when a payment is refunded.',
  unknown: 'That key doesn’t work. Copy it again from the email, with no spaces.',
};

/** Shown when Fast is chosen: what will be sent, or a way to get a pass. */
export function FastPass({ pass, onPass }: { pass: Pass | null; onPass: (p: Pass | null) => void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<'' | 'key' | 'buy'>('');
  const [wrong, setWrong] = useState('');

  const use = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy('key');
    setWrong('');
    const found = await checkPass(key);
    setBusy('');
    if (!found) return setWrong('The server didn’t answer. Try again in a moment.');
    if (found.state !== 'ready') setWrong(trouble[found.state]);
    if (found.state !== 'unknown') onPass(found);
  };
  const buy = async () => {
    setBusy('buy');
    setWrong('');
    await buyPass();
    setBusy('');
    setWrong('The checkout didn’t open. Try again in a moment.');
  };

  if (pass?.state === 'ready') {
    return (
      <div className="pass">
        <p><b>This sends the sound to our server.</b> It runs on Cloudflare, writes down the speech and doesn’t keep the sound or the words. The picture stays on this device.</p>
        <p className="pass-left">{describePass(pass)}. <button className="link" onClick={() => { forgetPass(); onPass(null); }}>Remove the pass from this browser</button></p>
      </div>
    );
  }
  return (
    <div className="pass">
      <p><b>Fast needs a pass.</b> {PRICE} covers 20 hours of recordings over 30 days. It doesn’t renew by itself. <a href="/fast-pass" target="_blank">About the pass</a></p>
      {!SELLING && <p>You can’t buy a pass yet. If you have a key, paste it here.</p>}
      {SELLING && <button className="btn sun" onClick={buy} disabled={!!busy}>{busy === 'buy' ? 'Opening the checkout' : `Get a pass, ${PRICE}`}</button>}
      <form onSubmit={use}>
        <label htmlFor="pass-key">{SELLING ? 'Or paste the key from your email' : 'Pass key'}</label>
        <div>
          <input id="pass-key" className="mono" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} aria-describedby="pass-wrong" />
          <button className="btn" disabled={!key.trim() || !!busy}>{busy === 'key' ? 'Checking' : 'Use it'}</button>
        </div>
      </form>
      <p id="pass-wrong" className="wrong" role="alert">{wrong || (pass ? trouble[pass.state] : '')}</p>
    </div>
  );
}

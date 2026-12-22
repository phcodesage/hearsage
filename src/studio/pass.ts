/** The Fast pass, as this browser knows it. The key is the only thing kept, and only here. */
export type PassState = 'ready' | 'used' | 'ended' | 'stopped' | 'unknown';
export type Pass = { key: string; state: PassState; leftMs: number; endsAt: number };

/** Off unless the build says so. "show" works for people with a key, and only "on" sells passes. */
export const SELLING = import.meta.env.VITE_FAST_PASS === 'on';
export const FAST = SELLING || import.meta.env.VITE_FAST_PASS === 'show';
export const PRICE = '$7';

const SLOT = 'hearsage:pass';

export const passKey = () => {
  try {
    return localStorage.getItem(SLOT);
  } catch {
    return null;
  }
};
export const forgetPass = () => {
  try {
    localStorage.removeItem(SLOT);
  } catch {
    /* nothing stored */
  }
};

/** What's left on a pass. Remembers the key once the server knows it. Null when the server can't be reached. */
export async function checkPass(key: string): Promise<Pass | null> {
  const clean = key.trim();
  if (!/^\S{8,200}$/.test(clean)) return { key: clean, state: 'unknown', leftMs: 0, endsAt: 0 };
  try {
    const r = await fetch('/api/pass', { headers: { Authorization: `Bearer ${clean}` } });
    if (!r.ok) return null;
    const pass = { key: clean, ...((await r.json()) as Omit<Pass, 'key'>) };
    if (pass.state !== 'unknown') {
      try {
        localStorage.setItem(SLOT, clean);
      } catch {
        // Private windows may refuse. The key still works until the tab closes.
      }
    }
    return pass;
  } catch {
    return null;
  }
}

/** Goes to the checkout. Resolves only when that fails. */
export async function buyPass(): Promise<void> {
  try {
    const r = await fetch('/api/buy', { method: 'POST' });
    const { url } = (await r.json()) as { url?: string };
    if (url) {
      location.assign(url);
      await new Promise(() => {});
    }
  } catch {
    // Falls through to the caller's message.
  }
}

/**
 * Reads the key the checkout sends back, and takes it out of the address right away.
 * The payment can land here a little before the server hears of it, so this asks a few times.
 */
export async function arriveFromCheckout(say: (text: string) => void): Promise<void> {
  const query = new URLSearchParams(location.search);
  if (!query.has('bought')) return;
  const key = query.get('license_key')?.split(',')[0];
  const paid = query.get('status');
  history.replaceState(history.state, '', location.pathname);
  if (paid && !/^(succeeded|active)$/.test(paid)) {
    return say(paid === 'processing' ? 'Your payment is still going through. The pass key comes by email when it’s done.' : 'That payment didn’t go through, so nothing was charged for a pass.');
  }
  if (!key) return say('Thank you! Your pass key is on its way by email.');
  say('Thank you! Getting your Fast pass ready.');
  for (let i = 0; i < 12; i++) {
    const pass = await checkPass(key);
    if (pass?.state === 'ready') return say(`Your Fast pass is ready: ${describePass(pass)}. Choose a file to use it.`);
    await new Promise((ok) => setTimeout(ok, Math.min(8000, 1500 + i * 1000)));
  }
  say('Your payment went through, but the pass is taking a while. The key is in your email. Try it in a few minutes.');
}

export function describePass(p: Pick<Pass, 'leftMs' | 'endsAt'>): string {
  const minutes = Math.floor(p.leftMs / 60_000);
  const h = Math.floor(minutes / 60);
  const left = h ? `${h} h${minutes % 60 ? ` ${minutes % 60} min` : ''}` : `${minutes} min`;
  return `${left} left, until ${new Date(p.endsAt).toLocaleDateString('en', { month: 'short', day: 'numeric' })}`;
}

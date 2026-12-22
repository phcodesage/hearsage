import type { Word } from './cues';
import { MODELS, RATE, type FailCode, type FromWorker, type ModelId, type RunRequest, type ToWorker } from './protocol';

export type Handlers = {
  on: (m: FromWorker) => void;
};

let worker: Worker | null = null;

/** Starts a listening job and returns the function that stops it. */
export function listen(job: Omit<RunRequest, 'type'>, on: (m: FromWorker) => void): () => void {
  worker ??= new Worker(new URL('./listen.worker.ts', import.meta.url), { type: 'module', name: 'listen' });
  const w = worker;
  let live = true;
  const finish = () => {
    live = false;
    w.onmessage = null;
    w.onerror = null;
  };
  w.onmessage = async (e: MessageEvent<FromWorker>) => {
    if (!live) return;
    if (e.data.type === 'need-pcm') {
      const pcm = await decodeWhole(job.file);
      if (live) send(w, { type: 'pcm', ...pcm }, pcm.samples ? [pcm.samples.buffer] : []);
      return;
    }
    if (e.data.type === 'done' || e.data.type === 'fail') finish();
    on(e.data);
  };
  w.onerror = (e) => {
    if (!live) return;
    finish();
    w.terminate();
    if (worker === w) worker = null;
    on({ type: 'fail', code: 'crashed', detail: e.message || 'The listener stopped' });
  };
  send(w, { type: 'run', ...job });
  return () => {
    if (!live) return;
    finish();
    // The speech model can't be interrupted mid-window, so end its thread. The files stay saved.
    w.terminate();
    if (worker === w) worker = null;
  };
}

const send = (w: Worker, m: ToWorker, move: Transferable[] = []) => w.postMessage(m, move);

/** For browsers that can't decode sound in pieces. Needs the whole file in memory. */
async function decodeWhole(file: File): Promise<{ samples: Float32Array | null; rate: number }> {
  try {
    const ctx = new OfflineAudioContext(1, 1, RATE);
    const audio = await ctx.decodeAudioData(await file.arrayBuffer());
    const mono = new Float32Array(audio.length);
    for (let c = 0; c < audio.numberOfChannels; c++) {
      const lane = audio.getChannelData(c);
      for (let i = 0; i < lane.length; i++) mono[i] += lane[i] / audio.numberOfChannels;
    }
    return { samples: mono, rate: audio.sampleRate };
  } catch {
    return { samples: null, rate: RATE };
  }
}

/** Speech models already saved in this browser. */
export async function savedModels(): Promise<Set<ModelId>> {
  const found = new Set<ModelId>();
  try {
    if (!(await caches.has('transformers-cache'))) return found;
    const urls = (await (await caches.open('transformers-cache')).keys()).map((r) => r.url);
    for (const id of Object.keys(MODELS) as ModelId[]) {
      const mine = urls.filter((u) => u.includes(MODELS[id].repo) && u.includes(MODELS[id].revision));
      if (mine.some((u) => u.includes('encoder_model')) && mine.some((u) => u.includes('decoder_model'))) found.add(id);
    }
  } catch {
    // Private windows may refuse storage. The model then downloads again next time.
  }
  return found;
}

export async function forgetModels(): Promise<void> {
  worker?.terminate();
  worker = null;
  await caches.delete('transformers-cache');
}

export const failText: Record<FailCode, { title: string; fix: string }> = {
  'no-audio': { title: 'There’s no sound in this file', fix: 'Check that it plays with sound on your device, then try again or pick another file.' },
  'cant-read': {
    title: 'This browser can’t open that kind of file',
    fix: 'MP4, MOV, WebM, MKV, MP3, M4A, WAV, OGG, Opus, FLAC and AAC work best. Convert it to MP4 or MP3 and drop it here again.',
  },
  offline: { title: 'The speech model didn’t download', fix: 'Check your connection and try again. It picks up any files it already saved.' },
  'too-big': { title: 'This device ran out of memory', fix: 'Close other tabs, switch to the Quick listener, or cut the recording into shorter parts.' },
  crashed: { title: 'The listener stopped partway', fix: 'Try again. If it stops at the same point, switch to the Quick listener.' },
  'server-busy': { title: 'The server is too busy right now', fix: 'Nothing was taken off your pass for the part it missed. Try again in a few minutes, or use Careful, which listens on this device.' },
  'server-far': { title: 'The connection dropped', fix: 'Check your connection and try again, or use Careful, which listens on this device.' },
  'pass-used': { title: 'Your Fast pass has no hours left', fix: 'Get another pass, or use Careful, which is free and listens on this device.' },
  'pass-ended': { title: 'Your Fast pass has ended', fix: 'Get another pass, or use Careful, which is free and listens on this device.' },
  'pass-stopped': { title: 'This Fast pass was switched off', fix: 'That happens when a payment is refunded. If it wasn’t, say hello from the page about the Fast pass.' },
  'pass-unknown': { title: 'That pass key doesn’t work', fix: 'Copy it again from the email you got when you bought it, with no spaces.' },
};

export type { Word };

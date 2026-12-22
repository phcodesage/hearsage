import { MODELS, RATE, type FailCode, type FromWorker, type ModelId, type RunRequest, type ToWorker } from './protocol';

let worker: Worker | null = null;
let workerName = '';
let greeted = false;

/** Starts a listening job and returns the function that stops it. */
export function listen(job: Omit<RunRequest, 'type'>, on: (m: FromWorker) => void): () => void {
  const name = job.gpu ? 'listen-gpu' : 'listen';
  if (worker && workerName !== name) {
    worker.terminate();
    worker = null;
  }
  workerName = name;
  if (!worker) greeted = false;
  worker ??= new Worker(new URL('./listen.worker.ts', import.meta.url), { type: 'module', name });
  const w = worker;
  let live = true;
  const finish = () => {
    live = false;
    w.onmessage = null;
    w.onerror = null;
  };
  w.onmessage = async (e: MessageEvent<FromWorker>) => {
    if (!live) return;
    if (e.data.type === 'hello') {
      greeted = true;
      return send(w, { type: 'run', ...job });
    }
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
  if (greeted) send(w, { type: 'run', ...job });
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

/** Speech models already saved in this browser. The graphics chip uses its own copies. */
export async function savedModels(gpu: { half: boolean } | null): Promise<Set<ModelId>> {
  const found = new Set<ModelId>();
  try {
    if (!(await caches.has('transformers-cache'))) return found;
    const urls = (await (await caches.open('transformers-cache')).keys()).map((r) => r.url);
    for (const id of Object.keys(MODELS) as ModelId[]) {
      const mine = urls.filter((u) => u.includes(MODELS[id].repo) && u.includes(MODELS[id].revision));
      const files = gpu ? [gpu.half ? 'encoder_model_fp16.onnx' : 'encoder_model.onnx', 'decoder_model_merged_q4.onnx'] : ['encoder_model_quantized.onnx', 'decoder_model_merged_quantized.onnx'];
      if (files.every((f) => mine.some((u) => u.endsWith(`/${f}`)))) found.add(id);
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
};

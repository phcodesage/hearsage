/** Opens the file, finds the speech and writes it down. Everything here runs on the visitor's device. */
import { ALL_FORMATS, AudioSampleSink, BlobSource, Input } from 'mediabunny';
import { env, pipeline, Tensor, WhisperTextStreamer } from '@huggingface/transformers';
import * as ort from 'onnxruntime-web/webgpu';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import wasmLoaderUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import { tidyWords, type Word } from './cues';
import { MODELS, RATE, type FailCode, type FromWorker, type ModelId, type RunRequest, type ToWorker } from './protocol';
import { listenThere, RemoteError } from './remote';
import { packSpans, Resampler, skipped, spansFrom, Tape, unpack, type Span } from './sound';

const post = (m: FromWorker, move: Transferable[] = []) => (self as unknown as Worker).postMessage(m, move);

class Fail extends Error {
  constructor(readonly code: FailCode, detail = '') {
    super(detail || code);
  }
}

env.allowLocalModels = false;
env.useWasmCache = false;
const wasm = env.backends.onnx.wasm!;
const asset = (u: string) => new URL(u, self.location.origin).href;
wasm.wasmPaths = { wasm: asset(wasmUrl), mjs: asset(wasmLoaderUrl) };
wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1)) : 1;

/* ------------------------------------------------------------------ sound */

let pcmReply: ((m: Extract<ToWorker, { type: 'pcm' }>) => void) | null = null;

/** Older browsers can't decode in pieces, so the page decodes the file whole and hands it over. */
async function decodeOnPage(): Promise<Tape> {
  const reply = new Promise<Extract<ToWorker, { type: 'pcm' }>>((ok) => (pcmReply = ok));
  post({ type: 'need-pcm' });
  const { samples, rate } = await reply;
  if (!samples) throw new Fail('cant-read');
  const tape = new Tape(samples.length / rate);
  tape.push(new Resampler(rate).push(samples, true));
  return tape;
}

async function readSound(file: File): Promise<Tape> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  let track;
  try {
    track = await input.getPrimaryAudioTrack();
  } catch {
    return decodeOnPage();
  }
  if (!track) throw new Fail('no-audio');
  if (typeof AudioDecoder === 'undefined' || !(await track.canDecode().catch(() => false))) return decodeOnPage();

  const total = await track.computeDuration();
  const tape = new Tape(total);
  let resampler: Resampler | null = null;
  let fed = 0;
  let told = 0;
  try {
    for await (const sample of new AudioSampleSink(track).samples()) {
      resampler ??= new Resampler(sample.sampleRate);
      const rate = resampler.from;
      const frames = sample.numberOfFrames;
      const mono = new Float32Array(frames);
      const lane = new Float32Array(frames);
      for (let c = 0; c < sample.numberOfChannels; c++) {
        sample.copyTo(lane, { planeIndex: c, format: 'f32-planar' });
        for (let i = 0; i < frames; i++) mono[i] += lane[i] / sample.numberOfChannels;
      }
      const at = sample.timestamp;
      sample.close();
      // Sound that starts late or skips must stay in step with the picture.
      const drift = Math.round(at * rate) - fed;
      if (drift > rate * 0.05) {
        for (let left = drift; left > 0; left -= rate) tape.push(resampler.push(new Float32Array(Math.min(left, rate))));
        fed += drift;
      }
      const skip = drift < -rate * 0.05 ? Math.min(frames, -drift) : 0;
      tape.push(resampler.push(skip ? mono.subarray(skip) : mono));
      fed += frames - skip;
      if (at - told > 5) {
        told = at;
        post({ type: 'decode', done: Math.min(1, at / total) });
      }
    }
  } catch (e) {
    if (tape.seconds < 1) return decodeOnPage();
    // A damaged ending still leaves everything before it.
    console.warn('Stopped reading early', e);
  }
  if (resampler) tape.push(resampler.push(new Float32Array(0), true));
  input.dispose();
  if (tape.length < RATE * 0.1) throw new Fail('no-audio');
  return tape;
}

/* ----------------------------------------------------------------- speech */

const FRAME = 512;

async function findSpeech(tape: Tape): Promise<Span[]> {
  const vad = await ort.InferenceSession.create(asset('/vad/silero_vad.onnx'), { executionProviders: ['wasm'], intraOpNumThreads: 1 });
  const frames = Math.floor(tape.length / FRAME);
  const odds = new Float32Array(frames);
  const sr = new ort.Tensor('int64', BigInt64Array.from([BigInt(RATE)]), []);
  let state = new ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128]);
  const window = new Float32Array(64 + FRAME);
  for (let f = 0; f < frames; f++) {
    window.copyWithin(0, FRAME);
    for (let i = 0; i < FRAME; i++) window[64 + i] = tape.data[f * FRAME + i] / 32768;
    const out = await vad.run({ input: new ort.Tensor('float32', window.slice(), [1, 64 + FRAME]), state, sr });
    odds[f] = (out.output.data as Float32Array)[0];
    state = out.stateN as typeof state;
    if (f % 2000 === 1999) post({ type: 'scan', done: f / frames });
  }
  await vad.release();
  post({ type: 'scan', done: 1 });
  return spansFrom(odds, FRAME / RATE, tape.seconds);
}

/* ------------------------------------------------------------------ words */

// The library's own types stop at the pipeline, and this reaches past it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Listener = any;
let loaded: { id: ModelId; listener: Promise<Listener> } | null = null;

function loadModel(id: ModelId): Promise<Listener> {
  if (loaded?.id === id) return loaded.listener;
  const previous = loaded?.listener;
  const { repo, revision, bytes } = MODELS[id];
  const files = new Map<string, number>();
  let told = 0;
  const listener = (async () => {
    await previous?.then((l) => l.dispose()).catch(() => {});
    // Part of the library asks for "main" even when given a revision, so pin it in the address itself.
    env.remotePathTemplate = `{model}/resolve/${revision}/`;
    return pipeline('automatic-speech-recognition', repo, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: (p: { status: string; file?: string; loaded?: number }) => {
        if (p.status !== 'progress' || !p.file || !p.loaded) return;
        files.set(p.file, p.loaded);
        const sum = [...files.values()].reduce((a, b) => a + b, 0);
        if (sum - told < 400_000) return;
        told = sum;
        post({ type: 'model', loaded: sum, total: Math.max(bytes, sum), ready: false });
      },
    });
  })();
  listener.then(
    () => post({ type: 'model', loaded: bytes, total: bytes, ready: true }),
    () => (loaded = null),
  );
  loaded = { id, listener };
  return listener;
}

async function guessLanguage(l: Listener, samples: Float32Array): Promise<{ code: string; sure: number }> {
  const config = l.model.generation_config;
  const { input_features } = await l.processor(samples);
  const start = new Tensor('int64', BigInt64Array.from([BigInt(config.decoder_start_token_id)]), [1, 1]);
  const { logits } = await l.model({ input_features, decoder_input_ids: start });
  const row = logits.data as Float32Array;
  const offset = row.length - logits.dims.at(-1);
  const scores = Object.entries(config.lang_to_id as Record<string, number>).map(([k, i]) => [k.replace(/[<|>]/g, ''), row[offset + i]] as const);
  const top = scores.reduce((a, b) => (b[1] > a[1] ? b : a));
  const sum = scores.reduce((a, [, v]) => a + Math.exp(v - top[1]), 0);
  return { code: top[0], sure: 1 / sum };
}

/** Whisper sometimes gets stuck repeating itself. True when the same few words fill the window. */
function stuck(words: { text: string }[]): boolean {
  if (words.length < 12) return false;
  const seen = new Set<string>();
  for (let i = 0; i + 2 < words.length; i++) seen.add(words.slice(i, i + 3).map((w) => w.text.trim().toLowerCase()).join(' '));
  return seen.size < (words.length - 2) * 0.45;
}

function gather(tape: Tape, pack: Span[]): Float32Array {
  const parts = pack.map((s) => tape.slice(s.from, s.to));
  const samples = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const p of parts) {
    samples.set(p, at);
    at += p.length;
  }
  return samples;
}

/** Tidies what a listener heard and puts it back at its place in the recording. */
function place(heard: Word[], pack: Span[], seconds: number): Word[] {
  return tidyWords(heard.filter((w) => !/^\s*[[(♪].*[\])♪]\s*$/.test(w.t)), seconds).map((w) => {
    const s = unpack(pack, w.s);
    return { t: w.t, s, e: Math.max(s + 0.02, unpack(pack, w.e, true)) };
  });
}

async function write(l: Listener, tape: Tape, pack: Span[], language: string, toEnglish: boolean): Promise<Word[]> {
  const samples = gather(tape, pack);
  const ask = async (extra: object) => {
    let text = '';
    const streamer = new WhisperTextStreamer(l.tokenizer, {
      skip_prompt: true,
      callback_function: (t: string) => post({ type: 'partial', text: (text += t) }),
    });
    const out = await l(samples, { return_timestamps: 'word', language, task: toEnglish ? 'translate' : 'transcribe', streamer, ...extra });
    return out.chunks as { text: string; timestamp: [number, number | null] }[];
  };
  let chunks = await ask({});
  if (stuck(chunks)) chunks = await ask({ no_repeat_ngram_size: 3, repetition_penalty: 1.15 });
  const words = chunks.map((c) => ({ t: c.text, s: c.timestamp[0], e: c.timestamp[1] ?? c.timestamp[0] + 0.3 }));
  return place(words, pack, samples.length / RATE);
}

/** Has the server write the packs down, a few at once, and posts them in order. */
async function writeThere(tape: Tape, packs: Span[][], job: RunRequest, speech: number) {
  const AT_ONCE = 3;
  let { language } = job;
  const ask = async (pack: Span[]) => {
    const samples = gather(tape, pack);
    const seconds = samples.length / RATE;
    const reply = await listenThere(samples, job.pass ?? '', language, job.toEnglish);
    let words = tidyWords(reply.words, seconds);
    // The listener sometimes stops early or jumps ahead, so have it hear what it skipped once more.
    for (const gap of skipped(words, seconds)) {
      const piece = samples.subarray(gap.from * RATE, gap.to * RATE);
      const again = await listenThere(piece, job.pass ?? '', language === 'auto' ? reply.language || 'auto' : language, job.toEnglish).catch(() => null);
      if (!again) break; // what was heard the first time still counts
      const found = tidyWords(again.words, gap.to - gap.from).map((w) => ({ t: w.t, s: w.s + gap.from, e: w.e + gap.from }));
      words = [...words.filter((w) => w.s < gap.from), ...found, ...words.filter((w) => w.s >= gap.from)];
    }
    return { words, language: reply.language };
  };
  let heard = 0;
  const tell = (pack: Span[], words: Word[]) => {
    const seconds = pack.reduce((a, s) => a + s.to - s.from, 0);
    heard += seconds;
    post({ type: 'words', words: place(words, pack, seconds), done: heard / speech });
  };
  // The first pack settles the language, so the rest can't each guess differently.
  const first = await ask(packs[0]);
  if (language === 'auto' && first.language) {
    language = first.language;
    post({ type: 'language', code: language, sure: 1 });
  }
  tell(packs[0], first.words);
  const waiting = new Map<number, Promise<{ words: Word[] }>>();
  for (let i = 1; i < packs.length; i++) {
    for (let j = i; j < Math.min(packs.length, i + AT_ONCE); j++) {
      if (waiting.has(j)) continue;
      const reply = ask(packs[j]);
      reply.catch(() => {}); // reported when its turn comes
      waiting.set(j, reply);
    }
    tell(packs[i], (await waiting.get(i)!).words);
    waiting.delete(i);
  }
}

async function run(job: RunRequest) {
  const model = job.model === 'fast' ? null : loadModel(job.model);
  model?.catch(() => {});
  if (!model) post({ type: 'model', loaded: 0, total: 0, ready: true });
  const tape = await readSound(job.file);
  const peaks = tape.peaks();
  post({ type: 'sound', peaks, duration: tape.seconds }, [peaks.buffer]);

  let spans: Span[];
  if (job.listenAnyway) spans = spansFrom(new Float32Array(Math.ceil(tape.length / FRAME)).fill(1), FRAME / RATE, tape.seconds);
  else spans = await findSpeech(tape);
  const speech = spans.reduce((a, s) => a + s.to - s.from, 0);
  if (speech < 0.3) return post({ type: 'done', speech: 0 });

  const packs = packSpans(spans);
  if (!model) {
    await writeThere(tape, packs, job, speech);
    return post({ type: 'done', speech });
  }

  const listener = await model.catch((e) => {
    throw new Fail(navigator.onLine === false || /fetch|network|load/i.test(String(e)) ? 'offline' : 'crashed', String(e));
  });

  let language = job.language;
  if (language === 'auto') {
    const first = packs[0];
    const middle = packs[Math.floor(packs.length / 2)];
    const tries = [];
    for (const p of new Set([first, middle])) {
      tries.push(await guessLanguage(listener, tape.slice(p[0].from, Math.min(p[p.length - 1].to, p[0].from + 29))));
    }
    const best = tries.reduce((a, b) => (b.sure > a.sure ? b : a));
    language = best.code;
    post({ type: 'language', code: best.code, sure: best.sure });
  }

  let heard = 0;
  for (const pack of packs) {
    const words = await write(listener, tape, pack, language, job.toEnglish);
    heard += pack.reduce((a, s) => a + s.to - s.from, 0);
    post({ type: 'words', words, done: heard / speech });
  }
  post({ type: 'done', speech });
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === 'pcm') return pcmReply?.(m);
  run(m).catch((err) => {
    console.error(err);
    const memory = /memory|allocation|Array buffer/i.test(String(err));
    const far = err instanceof RemoteError && ({ busy: 'server-busy', offline: 'server-far', used: 'pass-used', ended: 'pass-ended', stopped: 'pass-stopped', unknown: 'pass-unknown' } as const)[err.why];
    post({ type: 'fail', code: err instanceof Fail ? err.code : far || (memory ? 'too-big' : 'crashed'), detail: String(err?.message ?? err) });
  });
};

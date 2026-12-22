import type { Word } from './cues';

export type ModelId = 'quick' | 'careful';
/** 'fast' listens on the Fast pass server. The others listen on this device. */
export type ListenerId = ModelId | 'fast';

export const MODELS: Record<ModelId, { repo: string; revision: string; bytes: number; name: string; blurb: string }> = {
  quick: {
    repo: 'onnx-community/whisper-base_timestamped',
    revision: '608c49e61301901684bc36cac8f74b95ff6b5a8e',
    bytes: 81_000_000,
    name: 'Quick',
    blurb: 'Clear English, or an older phone',
  },
  careful: {
    repo: 'onnx-community/whisper-small_timestamped',
    revision: '65caa70f294b46e1c33ff820aae6b16d048ab818',
    bytes: 253_000_000,
    name: 'Careful',
    blurb: 'Filipino, Taglish, accents and noise',
  },
};

export type RunRequest = {
  type: 'run';
  file: File;
  model: ListenerId;
  /** The pass key. Needed for 'fast', and unused otherwise. */
  pass?: string;
  /** Whisper language code, or 'auto'. */
  language: string;
  /** Write the captions in English whatever is spoken. */
  toEnglish: boolean;
  /** Skip the speech check, for singing or very quiet voices. */
  listenAnyway: boolean;
};

export type ToWorker = RunRequest | { type: 'pcm'; samples: Float32Array | null; rate: number };

export type FailCode = 'no-audio' | 'cant-read' | 'offline' | 'too-big' | 'crashed' | 'server-busy' | 'server-far' | 'pass-used' | 'pass-ended' | 'pass-stopped' | 'pass-unknown';

export type FromWorker =
  | { type: 'decode'; done: number }
  | { type: 'need-pcm' }
  | { type: 'sound'; peaks: Uint8Array; duration: number }
  | { type: 'model'; loaded: number; total: number; ready: boolean }
  | { type: 'scan'; done: number }
  | { type: 'language'; code: string; sure: number }
  | { type: 'partial'; text: string }
  | { type: 'words'; words: Word[]; done: number }
  | { type: 'done'; speech: number }
  | { type: 'fail'; code: FailCode; detail: string };

/** Loudness readings per second, for the waveform. */
export const PEAKS_PER_SECOND = 50;
export const RATE = 16000;

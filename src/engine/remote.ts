/** Sends one short piece of speech to the Fast pass server. Only used after the visitor says so, per recording. */
import { AudioSample, AudioSampleSource, BufferTarget, canEncodeAudio, OggOutputFormat, Output } from 'mediabunny';
import type { Word } from './cues';
import { RATE } from './protocol';

export type PassProblem = 'used' | 'ended' | 'stopped' | 'unknown';
export class RemoteError extends Error {
  constructor(readonly why: PassProblem | 'busy' | 'offline') {
    super(why);
  }
}

const BITRATE = 32_000;
let opus: Promise<boolean> | null = null;

/** Opus is about a tenth of the size of plain sound, which matters on mobile data. */
async function pack(samples: Float32Array): Promise<Uint8Array<ArrayBuffer>> {
  opus ??= canEncodeAudio('opus', { numberOfChannels: 1, sampleRate: RATE, bitrate: BITRATE }).catch(() => false);
  if (await opus) {
    try {
      const target = new BufferTarget();
      const output = new Output({ format: new OggOutputFormat(), target });
      const source = new AudioSampleSource({ codec: 'opus', bitrate: BITRATE });
      output.addAudioTrack(source);
      await output.start();
      // Half-second pieces keep the encoder's queue short.
      for (let at = 0; at < samples.length; at += RATE / 2) {
        const sample = new AudioSample({ data: samples.slice(at, at + RATE / 2), format: 'f32', numberOfChannels: 1, sampleRate: RATE, timestamp: at / RATE });
        await source.add(sample);
        sample.close();
      }
      await output.finalize();
      return new Uint8Array(target.buffer!);
    } catch (e) {
      console.warn('Opus did not work here, sending plain sound', e);
      opus = Promise.resolve(false);
    }
  }
  return wav(samples);
}

export function wav(samples: Float32Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(out.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
  text(0, 'RIFF');
  v.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, 'data');
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
  return out;
}

const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export async function listenThere(samples: Float32Array, key: string, language: string, toEnglish: boolean): Promise<{ words: Word[]; language: string }> {
  const body = await pack(samples);
  const query = new URLSearchParams({ ...(language !== 'auto' && { language }), ...(toEnglish && { english: '1' }) });
  let why: RemoteError['why'] = 'busy';
  for (let tries = 0; tries < 4; tries++) {
    if (tries) await pause(1000 * 2 ** tries);
    let r: Response;
    try {
      r = await fetch(`/api/listen?${query}`, { method: 'POST', body, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/octet-stream' } });
    } catch {
      why = 'offline';
      continue;
    }
    if (r.ok) return r.json();
    const { error } = (await r.json().catch(() => ({}))) as { error?: string };
    if (r.status === 401 || r.status === 402) throw new RemoteError((error as PassProblem) ?? 'unknown');
    why = 'busy';
    if (r.status < 500 && r.status !== 429) break;
  }
  throw new RemoteError(why);
}

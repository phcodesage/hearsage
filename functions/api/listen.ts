import { Buffer } from 'node:buffer';
import { closed, json, type Env } from '../../server/env';
import { giveBack, hashKey, keyFrom, readPass, takeTime } from '../../server/pass';
import { MAX_BYTES, MAX_SECONDS, secondsOf } from '../../server/sound';

const MODEL = '@cf/openai/whisper-large-v3-turbo';

/**
 * Writes down one short piece of speech. The sound is held in memory for this request, handed to
 * Workers AI, and dropped. Nothing here stores or logs the sound or the words, and nothing should.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const shut = closed(env);
  if (shut) return shut;
  const key = keyFrom(request);
  if (!key) return json({ error: 'unknown' }, 401);
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BYTES) return json({ error: 'too-long' }, 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_BYTES) return json({ error: 'too-long' }, 413);
  const seconds = secondsOf(bytes);
  if (seconds === null) return json({ error: 'cant-read' }, 415);
  if (seconds > MAX_SECONDS) return json({ error: 'too-long' }, 413);

  const query = new URL(request.url).searchParams;
  const language = query.get('language') ?? '';
  if (language && !/^[a-z]{2,3}$/.test(language)) return json({ error: 'language' }, 400);

  const hash = await hashKey(key);
  const cost = Math.ceil(seconds * 1000);
  const pass = await takeTime(env.DB, hash, cost);
  if (!pass) {
    const { state } = await readPass(env.DB, hash);
    // A pass with less left than this piece needs is as good as used up.
    return json({ error: state === 'ready' ? 'used' : state }, 402);
  }

  try {
    const out = await env.AI.run(MODEL, {
      audio: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64'),
      task: query.get('english') === '1' ? 'translate' : 'transcribe',
      ...(language && { language }),
      condition_on_previous_text: false,
    });
    const words = (out.segments ?? []).flatMap((s) =>
      s.words?.length
        ? s.words.map((w) => ({ t: w.word ?? '', s: w.start ?? 0, e: w.end ?? 0 }))
        : [{ t: s.text ?? '', s: s.start ?? 0, e: s.end ?? 0 }],
    );
    return json({ words, language: out.transcription_info?.language ?? language, leftMs: pass.leftMs });
  } catch (e) {
    await giveBack(env.DB, hash, cost);
    // The message can't hold any of the sound, so it's safe to keep for fixing things.
    console.error('listener failed', e instanceof Error ? e.name : 'unknown');
    return json({ error: 'busy' }, 503);
  }
};

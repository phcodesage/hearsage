import { Buffer } from 'node:buffer';
import { hashKey } from '../../server/pass';
import { secondsOf } from '../../server/sound';

/** Measures the listener on test clips. Only for this throwaway branch, and only with the key. */
export const onRequestPost: PagesFunction<{ AI: Ai }> = async ({ request, env }) => {
  if ((await hashKey(request.headers.get('X-Bench') ?? '')) !== '6da867afa46efe563eddd733337b83c726124f822641602d7d6041b31aae2ef4') return new Response('no', { status: 404 });
  const bytes = new Uint8Array(await request.arrayBuffer());
  const seconds = secondsOf(bytes);
  if (!seconds || seconds > 36) return Response.json({ error: 'sound', seconds }, { status: 400 });
  const language = new URL(request.url).searchParams.get('language') || undefined;
  const t = Date.now();
  try {
    const out = await env.AI.run('@cf/openai/whisper-large-v3-turbo', { audio: Buffer.from(bytes).toString('base64'), task: 'transcribe', condition_on_previous_text: false, ...(language && { language }) });
    return Response.json({ seconds, ms: Date.now() - t, out });
  } catch (e) {
    return Response.json({ error: String(e) }, { status: 500 });
  }
};

import { closed, json, type Env } from '../../server/env';
import { forgetOld, hashKey, keyFrom, readPass } from '../../server/pass';

/** What's left on a pass. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const shut = closed(env);
  if (shut) return shut;
  waitUntil(forgetOld(env.DB));
  const key = keyFrom(request);
  return json(key ? await readPass(env.DB, await hashKey(key)) : { state: 'unknown', leftMs: 0, endsAt: 0 });
};

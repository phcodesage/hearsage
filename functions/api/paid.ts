import { json, type Env } from '../../server/env';
import { trusted, type PaymentEvent } from '../../server/dodo';
import { addPass, forgetOld, stopPass } from '../../server/pass';

/**
 * Payment events. A sale switches a pass on; a refund, a lost dispute or a withdrawn key switches it off.
 * Stays open when sales are closed, so refunds still count.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.DODO_WEBHOOK_SECRET) return json({ error: 'closed' }, 404);
  const body = await request.text();
  if (!(await trusted(request, body, env.DODO_WEBHOOK_SECRET))) return json({ error: 'signature' }, 401);
  const { type, timestamp, data } = JSON.parse(body) as PaymentEvent;
  const at = Date.parse(timestamp) || Date.now();
  const time = (s?: string | null) => (s ? Date.parse(s) || null : null);

  if (type === 'license_key.created' && data.key && data.product_id === env.DODO_PRODUCT) {
    await addPass(env.DB, { key: data.key, paymentId: data.payment_id ?? null, endsAt: time(data.expires_at), at });
  } else if (type === 'entitlement_grant.revoked') {
    await stopPass(env.DB, { key: data.license_key?.key, paymentId: data.payment_id, at });
  } else if ((type === 'refund.succeeded' || type === 'dispute.lost') && data.payment_id) {
    await stopPass(env.DB, { paymentId: data.payment_id, at });
  }
  await forgetOld(env.DB);
  return json({ ok: true });
};

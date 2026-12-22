import { closed, json, type Env } from '../../server/env';

/** Opens a checkout at the payment service and says where it is. No card details ever come here. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const shut = closed(env);
  if (shut) return shut;
  const { origin } = new URL(request.url);
  if (request.headers.get('Origin') !== origin) return json({ error: 'origin' }, 403);
  const { DODO_API, DODO_API_KEY, DODO_PRODUCT } = env;
  if (!DODO_API || !DODO_API_KEY || !DODO_PRODUCT) return json({ error: 'closed' }, 404);

  // GCash only shows on a checkout billed in pesos to someone in the Philippines.
  const home = request.cf?.country === 'PH';
  const r = await fetch(`${DODO_API}/checkouts`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${DODO_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      product_cart: [{ product_id: DODO_PRODUCT, quantity: 1 }],
      return_url: `${origin}/?bought=1`,
      ...(home && { billing_currency: 'PHP', billing_address: { country: 'PH' }, allowed_payment_method_types: ['gcash', 'credit', 'debit'] }),
    }),
  }).catch(() => null);
  if (!r?.ok) {
    console.error('checkout refused', r?.status);
    return json({ error: 'busy' }, 502);
  }
  const { checkout_url } = await r.json<{ checkout_url?: string }>();
  const ok = checkout_url && URL.canParse(checkout_url) && /^https:\/\/([\w-]+\.)*dodopayments\.com$/.test(new URL(checkout_url).origin);
  return ok ? json({ url: checkout_url }) : json({ error: 'busy' }, 502);
};

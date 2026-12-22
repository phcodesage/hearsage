export type Env = {
  /** Workers AI, which runs the bigger listener. */
  AI: Ai;
  /** D1 database holding the passes. */
  DB: D1Database;
  /** 'on' once passes can be bought. Anything else closes every route here. */
  FAST_PASS?: string;
  /** https://live.dodopayments.com, or https://test.dodopayments.com for test payments. */
  DODO_API?: string;
  DODO_PRODUCT?: string;
  /** Secrets. Set them in Cloudflare, never in this repo. */
  DODO_API_KEY?: string;
  DODO_WEBHOOK_SECRET?: string;
};

export const PASS_DAYS = 30;
export const PASS_HOURS = 20;

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' },
  });

export const closed = (env: Env) => (env.FAST_PASS === 'on' ? null : json({ error: 'closed' }, 404));

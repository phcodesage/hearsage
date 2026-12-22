/** Checks a payment event really comes from the payment service (Standard Webhooks: HMAC-SHA256 over id.time.body). */
export async function trusted(request: Request, body: string, secret: string, now = Date.now()): Promise<boolean> {
  const id = request.headers.get('webhook-id');
  const time = request.headers.get('webhook-timestamp');
  const signatures = request.headers.get('webhook-signature');
  if (!id || !time || !signatures || !(Math.abs(now / 1000 - Number(time)) < 300)) return false;
  const raw = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  try {
    const key = await crypto.subtle.importKey('raw', raw(secret.replace(/^whsec_/, '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const signed = new TextEncoder().encode(`${id}.${time}.${body}`);
    for (const s of signatures.split(' ')) {
      const [version, value] = s.split(',');
      if (version === 'v1' && value && (await crypto.subtle.verify('HMAC', key, raw(value), signed))) return true;
    }
  } catch {
    // A signature that isn't base64 is not a signature.
  }
  return false;
}

export type PaymentEvent = {
  type: string;
  timestamp: string;
  data: {
    product_id?: string;
    payment_id?: string | null;
    /** On license_key.created. */
    key?: string;
    expires_at?: string | null;
    status?: string;
    /** On entitlement_grant events. */
    license_key?: { key: string; expires_at?: string | null } | null;
  };
};

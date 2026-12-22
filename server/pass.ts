import { PASS_DAYS, PASS_HOURS } from './env';

export type PassState = 'ready' | 'used' | 'ended' | 'stopped' | 'unknown';
export type PassStatus = { state: PassState; leftMs: number; endsAt: number };
type Row = { ends_at: number; limit_ms: number; used_ms: number; revoked: number };

export async function hashKey(key: string): Promise<string> {
  const bits = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key.trim()));
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The key travels in a header, so it stays out of addresses and logs. */
export function keyFrom(request: Request): string | null {
  const m = /^Bearer (\S{8,200})$/.exec(request.headers.get('Authorization') ?? '');
  return m ? m[1] : null;
}

const status = (row: Row | null, now: number): PassStatus => {
  if (!row) return { state: 'unknown', leftMs: 0, endsAt: 0 };
  const leftMs = Math.max(0, row.limit_ms - row.used_ms);
  const state = row.revoked ? 'stopped' : row.ends_at <= now ? 'ended' : leftMs < 1000 ? 'used' : 'ready';
  return { state, leftMs, endsAt: row.ends_at };
};

export async function readPass(db: D1Database, hash: string, now = Date.now()): Promise<PassStatus> {
  return status(await db.prepare('SELECT ends_at, limit_ms, used_ms, revoked FROM passes WHERE key_hash = ?').bind(hash).first<Row>(), now);
}

/** Takes time off a pass in one statement, so parallel requests can't spend the same minute twice. */
export async function takeTime(db: D1Database, hash: string, ms: number, now = Date.now()): Promise<PassStatus | null> {
  const row = await db
    .prepare('UPDATE passes SET used_ms = used_ms + ?1 WHERE key_hash = ?2 AND revoked = 0 AND ends_at > ?3 AND used_ms + ?1 <= limit_ms RETURNING ends_at, limit_ms, used_ms, revoked')
    .bind(ms, hash, now)
    .first<Row>();
  return row && { state: 'ready', leftMs: row.limit_ms - row.used_ms, endsAt: row.ends_at };
}

export const giveBack = (db: D1Database, hash: string, ms: number) =>
  db.prepare('UPDATE passes SET used_ms = max(0, used_ms - ?) WHERE key_hash = ?').bind(ms, hash).run();

export async function addPass(db: D1Database, p: { key: string; paymentId: string | null; endsAt: number | null; at: number }) {
  await db
    .prepare(
      `INSERT INTO passes (key_hash, payment_id, ends_at, limit_ms, changed_at, revoked)
       VALUES (?1, ?2, ?3, ?4, ?5, EXISTS (SELECT 1 FROM stopped_payments WHERE payment_id = ?2 AND at >= ?5))
       ON CONFLICT (key_hash) DO UPDATE SET revoked = excluded.revoked, ends_at = excluded.ends_at, changed_at = excluded.changed_at
       WHERE excluded.changed_at > passes.changed_at`,
    )
    .bind(await hashKey(p.key), p.paymentId, p.endsAt ?? p.at + PASS_DAYS * 86_400_000, PASS_HOURS * 3_600_000, p.at)
    .run();
}

export async function stopPass(db: D1Database, by: { key?: string | null; paymentId?: string | null; at: number }) {
  const hash = by.key ? await hashKey(by.key) : null;
  if (by.paymentId) {
    await db.prepare('INSERT INTO stopped_payments (payment_id, at) VALUES (?1, ?2) ON CONFLICT (payment_id) DO UPDATE SET at = max(at, excluded.at)').bind(by.paymentId, by.at).run();
  }
  await db
    .prepare('UPDATE passes SET revoked = 1, changed_at = ?3 WHERE (key_hash = ?1 OR payment_id = ?2) AND changed_at <= ?3')
    .bind(hash, by.paymentId ?? null, by.at)
    .run();
}

const KEEP = 365 * 86_400_000;

/** The privacy page says a pass is forgotten about a year after it ends. This is where that happens. */
export const forgetOld = (db: D1Database, now = Date.now()) =>
  db.batch([
    db.prepare('DELETE FROM passes WHERE ends_at < ?').bind(now - KEEP),
    db.prepare('DELETE FROM stopped_payments WHERE at < ?').bind(now - KEEP),
  ]);

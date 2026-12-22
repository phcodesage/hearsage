-- One row per Fast pass. The key itself is never stored, only its SHA-256, and nothing says who bought it.
CREATE TABLE passes (
  key_hash   TEXT PRIMARY KEY,
  payment_id TEXT,
  ends_at    INTEGER NOT NULL,          -- ms since 1970
  limit_ms   INTEGER NOT NULL,          -- sound the pass covers
  used_ms    INTEGER NOT NULL DEFAULT 0,
  revoked    INTEGER NOT NULL DEFAULT 0,
  changed_at INTEGER NOT NULL           -- time of the last payment event applied, so late ones can't undo newer ones
);
CREATE INDEX passes_payment ON passes (payment_id);

-- Refunded or withdrawn payments. Events can arrive in any order, so a refund may come before its sale.
CREATE TABLE stopped_payments (payment_id TEXT PRIMARY KEY, at INTEGER NOT NULL);

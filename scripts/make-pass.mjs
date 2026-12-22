/** Makes a Fast pass by hand: npm run pass -- <hours> <days>. The database only ever sees the key's hash. */
import { createHash, randomBytes } from 'node:crypto';

const [hours, days] = process.argv.slice(2).map(Number);
if (!(hours > 0 && hours <= 20 && days > 0 && days <= 60)) {
  console.error('Say how many hours (up to 20) and days (up to 60), like: npm run pass -- 2 30');
  process.exit(1);
}
const key = `HARE-${randomBytes(12).toString('hex').toUpperCase().match(/.{6}/g).join('-')}`;
const hash = createHash('sha256').update(key).digest('hex');
const now = Date.now();
console.log(`Key: ${key}\n\nRun this in the D1 console:\nINSERT INTO passes (key_hash, payment_id, ends_at, limit_ms, changed_at) VALUES ('${hash}', NULL, ${now + days * 86_400_000}, ${hours * 3_600_000}, ${now});`);

/**
 * The Fast pass from buying to captions, on this machine: real functions, real database engine, real browser.
 * Only the listener and the payment service are stand-ins. Build with VITE_FAST_PASS=on and CONTACT_EMAIL first.
 *
 *   npm run test:fast
 */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const OUT = 'test-results';
mkdirSync(OUT, { recursive: true });
const URL_ = 'http://localhost:4197';
const CONFIG = JSON.parse(readFileSync('tests/fast/wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, ''));
/** Made up for this run only. */
const makeSecret = () => `whsec_${randomBytes(24).toString('base64')}`;
const SECRET = makeSecret();
const SAMPLE = 'public/sample/hello-from-hearsage.mp4';

/* ---------------------------------------------------------------- stand-ins */

const heard = [];
const checkouts = [];
let broken = 0; // how many listening requests to fail next
let slow = 0;
let lazy = 0; // how many times to stop listening halfway
const fake = createServer(async (req, res) => {
  const body = JSON.parse(Buffer.concat(await req.toArray()).toString() || '{}');
  const send = (o, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
  if (req.url === '/checkouts') {
    checkouts.push({ body, auth: req.headers.authorization });
    return send({ session_id: 'cks_1', checkout_url: 'https://test.checkout.dodopayments.com/session/cks_1' });
  }
  if (req.url === '/ai') {
    const sound = Buffer.from(body.audio, 'base64');
    heard.push({ kind: sound.toString('latin1', 0, 4), bytes: sound.length, language: body.language, task: body.task, model: body.model });
    if (slow) await new Promise((ok) => setTimeout(ok, slow));
    if (broken > 0) return broken--, send({}, 500);
    const n = heard.length;
    // Plain sound says how long it is. The app sends about 4000 bytes of Opus a second, and more never hurts here.
    const seconds = sound.toString('latin1', 0, 4) === 'RIFF' ? (sound.length - 44) / 32000 : Math.min(28, sound.length / 3000);
    const until = lazy > 0 ? (lazy--, seconds / 3) : seconds;
    const words = Array.from({ length: Math.max(1, Math.floor(until / 0.5)) }, (_, i) => ({ word: ` word${n}x${i}`, start: i * 0.5, end: i * 0.5 + 0.4 }));
    return send({ text: words.map((w) => w.word).join(''), transcription_info: { language: 'tl', duration: seconds }, segments: [{ start: 0, end: until, text: '', words }] });
  }
  send({}, 404);
}).listen(4198, '127.0.0.1');

/* ------------------------------------------------------------------- server */

const state = mkdtempSync(join(tmpdir(), 'hearsage-'));
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', CI: '1' };
const wrangler = (...args) => {
  const r = spawnSync('npx', ['wrangler', ...args], { env, encoding: 'utf8' });
  if (r.status) throw new Error(r.stdout + r.stderr);
  return r.stdout;
};
wrangler('pages', 'functions', 'build', '--outdir', 'tests/fast/build', '--build-output-directory', 'dist', '--compatibility-date', CONFIG.compatibility_date, '--compatibility-flags', 'nodejs_compat');
wrangler('d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state, '-c', 'tests/fast/wrangler.jsonc');
const server = spawn('npx', ['wrangler', 'dev', '-c', 'tests/fast/wrangler.jsonc', '--port', '4197', '--persist-to', state, '--log-level', 'log', '--var', `DODO_WEBHOOK_SECRET:${SECRET}`], { env, detached: true });
let log = '';
server.stdout.on('data', (d) => (log += d));
server.stderr.on('data', (d) => (log += d));
for (let i = 0; ; i++) {
  if (await fetch(`${URL_}/api/pass`).then((r) => r.ok, () => false)) break;
  if (i > 120) throw new Error(`the server did not start\n${log}`);
  await new Promise((ok) => setTimeout(ok, 500));
}

/* -------------------------------------------------------------------- tools */

const pass = (key) => fetch(`${URL_}/api/pass`, { headers: { Authorization: `Bearer ${key}` } }).then((r) => r.json());
const listen = (key, body, query = '') => fetch(`${URL_}/api/listen${query}`, { method: 'POST', body, headers: { Authorization: `Bearer ${key}` } });
let events = 0;
const event = async (type, data, { secret = SECRET, at = Date.now(), sentAt = Date.now() } = {}) => {
  const body = JSON.stringify({ business_id: 'bus_1', type, timestamp: new Date(at).toISOString(), data });
  const id = `evt_${++events}`;
  const time = String(Math.floor(sentAt / 1000));
  const sign = createHmac('sha256', Buffer.from(secret.replace('whsec_', ''), 'base64')).update(`${id}.${time}.${body}`).digest('base64');
  return fetch(`${URL_}/api/paid`, { method: 'POST', body, headers: { 'webhook-id': id, 'webhook-timestamp': time, 'webhook-signature': `v1,${sign}` } });
};
const sell = (key, extra = {}, options) => event('license_key.created', { key, product_id: 'pdt_fastpass', payment_id: `pay_${key}`, status: 'active', expires_at: null, ...extra }, options);
const wav = (seconds) => {
  const n = Math.round(16000 * seconds);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  return b;
};
const sql = (q) => JSON.parse(wrangler('d1', 'execute', 'DB', '--local', '--persist-to', state, '-c', 'tests/fast/wrangler.jsonc', '--json', '--command', q))[0].results;
const HOUR = 3_600_000;

let failed = 0;
async function check(name, run) {
  const t = Date.now();
  try {
    await run();
    console.log(`ok    ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n      ${e.stack?.split('\n').slice(0, 7).join('\n      ')}`);
  }
}

/* ------------------------------------------------------------------- checks */

await check('a sale switches a pass on, for 20 hours and 30 days', async () => {
  assert.equal((await pass('KEY-ONE-0001')).state, 'unknown');
  assert.equal((await sell('KEY-ONE-0001')).status, 200);
  const p = await pass('KEY-ONE-0001');
  assert.equal(p.state, 'ready');
  assert.equal(p.leftMs, 20 * HOUR);
  assert.ok(Math.abs(p.endsAt - Date.now() - 30 * 24 * HOUR) < 60_000);
});

await check('forged, stale and unrelated events do nothing', async () => {
  assert.equal((await sell('KEY-BAD-0001', {}, { secret: makeSecret() })).status, 401);
  assert.equal((await sell('KEY-BAD-0002', {}, { sentAt: Date.now() - 20 * 60_000 })).status, 401);
  assert.equal((await fetch(`${URL_}/api/paid`, { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await sell('KEY-BAD-0003', { product_id: 'pdt_something_else' })).status, 200);
  for (const k of ['KEY-BAD-0001', 'KEY-BAD-0002', 'KEY-BAD-0003']) assert.equal((await pass(k)).state, 'unknown');
});

await check('listening takes the real length off the pass, whatever the sender says', async () => {
  const r = await listen('KEY-ONE-0001', wav(10), '?language=tl');
  assert.equal(r.status, 200);
  const out = await r.json();
  assert.equal(out.words.length, 20);
  assert.equal(out.leftMs, 20 * HOUR - 10_000);
  assert.equal(heard.at(-1).model, '@cf/openai/whisper-large-v3-turbo');
  assert.equal(heard.at(-1).language, 'tl');
});

await check('a failed listen costs nothing', async () => {
  const before = (await pass('KEY-ONE-0001')).leftMs;
  broken = 1;
  assert.equal((await listen('KEY-ONE-0001', wav(10))).status, 503);
  assert.equal((await pass('KEY-ONE-0001')).leftMs, before);
});

await check('bad sound, no key and odd requests are turned away', async () => {
  const n = heard.length;
  assert.equal((await fetch(`${URL_}/api/listen`, { method: 'POST', body: wav(2) })).status, 401);
  assert.equal((await listen('NOT-A-REAL-KEY', wav(2))).status, 402);
  assert.equal((await listen('KEY-ONE-0001', Buffer.from('hello there'))).status, 415);
  assert.equal((await listen('KEY-ONE-0001', wav(45))).status, 413);
  assert.equal((await listen('KEY-ONE-0001', wav(2), '?language=DROP%20TABLE')).status, 400);
  const lying = wav(8);
  lying.writeUInt32LE(320, 40);
  assert.equal((await listen('KEY-ONE-0001', lying)).status, 415);
  assert.equal(heard.length, n, 'something reached the listener');
});

await check('parallel requests can’t overspend the last minute', async () => {
  await sell('KEY-LAST-MINUTE');
  sql(`UPDATE passes SET used_ms = limit_ms - 60000 WHERE payment_id = 'pay_KEY-LAST-MINUTE'`);
  const codes = await Promise.all(Array.from({ length: 12 }, () => listen('KEY-LAST-MINUTE', wav(20)).then((r) => r.status)));
  assert.equal(codes.filter((c) => c === 200).length, 3);
  assert.equal(codes.filter((c) => c === 402).length, 9);
  const p = await pass('KEY-LAST-MINUTE');
  assert.deepEqual([p.state, p.leftMs], ['used', 0]);
});

await check('a pass ends, and a refund or a withdrawn key stops it for good', async () => {
  await sell('KEY-OLD-00001', { expires_at: new Date(Date.now() - 1000).toISOString() });
  assert.equal((await pass('KEY-OLD-00001')).state, 'ended');
  assert.equal((await listen('KEY-OLD-00001', wav(2))).status, 402);

  const sold = Date.now();
  await sell('KEY-REFUND-01', {}, { at: sold });
  await event('refund.succeeded', { payment_id: 'pay_KEY-REFUND-01' }, { at: sold + 5000 });
  assert.equal((await pass('KEY-REFUND-01')).state, 'stopped');
  await sell('KEY-REFUND-01', {}, { at: sold }); // the payment service may send the sale again
  assert.equal((await pass('KEY-REFUND-01')).state, 'stopped');

  await sell('KEY-REVOKE-01', {}, { at: sold });
  await event('entitlement_grant.revoked', { payment_id: null, license_key: { key: 'KEY-REVOKE-01' } }, { at: sold + 5000 });
  assert.equal((await pass('KEY-REVOKE-01')).state, 'stopped');
  assert.equal((await pass('KEY-ONE-0001')).state, 'ready', 'another pass was stopped too');
});

await check('a refund that arrives before the sale still wins', async () => {
  const sold = Date.now();
  await event('refund.succeeded', { payment_id: 'pay_KEY-EARLY-001' }, { at: sold + 5000 });
  await sell('KEY-EARLY-001', {}, { at: sold });
  assert.equal((await pass('KEY-EARLY-001')).state, 'stopped');
});

await check('a pass is forgotten about a year after it ends', async () => {
  await sell('KEY-ANCIENT-1', { expires_at: new Date(Date.now() - 366 * 24 * HOUR).toISOString() });
  await sell('KEY-LASTYEAR1', { expires_at: new Date(Date.now() - 300 * 24 * HOUR).toISOString() });
  assert.equal((await pass('KEY-ANCIENT-1')).state, 'unknown');
  assert.equal((await pass('KEY-LASTYEAR1')).state, 'ended');
});

await check('a pass made by hand works', async () => {
  const [, key, line] = /Key: (\S+)[\s\S]*?(INSERT .*)/.exec(spawnSync('node', ['scripts/make-pass.mjs', '2', '30'], { encoding: 'utf8' }).stdout);
  sql(line);
  const p = await pass(key);
  assert.deepEqual([p.state, p.leftMs], ['ready', 2 * HOUR]);
});

await check('the database holds no key, name or email', async () => {
  const rows = sql('SELECT * FROM passes');
  assert.ok(rows.length >= 5);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['changed_at', 'ends_at', 'key_hash', 'limit_ms', 'payment_id', 'revoked', 'used_ms']);
  assert.ok(rows.some((r) => r.key_hash === createHash('sha256').update('KEY-ONE-0001').digest('hex')));
  assert.ok(rows.every((r) => /^[0-9a-f]{64}$/.test(r.key_hash)));
});

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const open = async (options = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  const page = await ctx.newPage();
  ctx.errors = [];
  ctx.sent = [];
  page.on('pageerror', (e) => ctx.errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && ctx.errors.push(m.text()));
  page.on('request', (r) => r.url().includes('/api/listen') && ctx.sent.push(r.url()));
  await page.goto(URL_);
  return { ctx, page };
};
const phase = (page, name) => page.waitForSelector(`.studio[data-phase=${name}]`, { timeout: 60_000 });

const { ctx, page } = await open();
await check('buying: price section, checkout, and back with the key', async () => {
  assert.equal(await page.evaluate(() => crossOriginIsolated), true);
  await page.locator('#price').screenshot({ path: `${OUT}/fast-price.png` });
  // The payment page itself belongs to the payment service, so only the trip there and back is tried.
  await ctx.route('https://test.checkout.dodopayments.com/**', async (route) => {
    await sell('KEY-BUYER-001');
    await route.fulfill({ status: 302, headers: { Location: `${URL_}/?bought=1&payment_id=pay_1&status=succeeded&license_key=KEY-BUYER-001&email=a%40b.c` } });
  });
  await page.click('#buy');
  await page.waitForSelector('text=Your Fast pass is ready: 20 h left', { timeout: 30_000 });
  assert.equal(page.url(), `${URL_}/`, 'the key stayed in the address');
  const { body, auth } = checkouts.at(-1);
  assert.deepEqual(body.product_cart, [{ product_id: 'pdt_fastpass', quantity: 1 }]);
  assert.equal(body.return_url, `${URL_}/?bought=1`);
  assert.equal(auth, 'Bearer test-only');
  await page.screenshot({ path: `${OUT}/fast-arrived.png` });
});

await check('nothing is sent until the send button, then captions come back in order', async () => {
  const n = heard.length;
  await page.setInputFiles('#file', SAMPLE);
  await phase(page, 'setup');
  await page.click('.listeners .on-server');
  await page.waitForSelector('text=This sends the sound to our server.');
  await page.screenshot({ path: `${OUT}/fast-setup.png`, fullPage: true });
  await page.waitForTimeout(500);
  assert.equal(ctx.sent.length, 0);
  assert.equal(heard.length, n);
  await page.click('text=Send the sound and write the captions');
  await phase(page, 'editing');
  assert.equal(heard.at(-1).kind, 'OggS', 'sent uncompressed');
  assert.ok(heard.at(-1).bytes < 120_000, `sent ${heard.at(-1).bytes} bytes`);
  const text = (await page.$$eval('.cue textarea', (all) => all.map((t) => t.value))).join(' ');
  assert.match(text, /word\d+x0/);
  const left = (await pass('KEY-BUYER-001')).leftMs;
  const used = 20 * HOUR - left;
  assert.ok(used > 12_000 && used < 20_500, `took ${used} ms for a 20-second clip`);
});

await check('the free listeners never touch the server', async () => {
  const fresh = await open();
  await fresh.page.setInputFiles('#file', SAMPLE);
  await fresh.page.click('.listeners >> text=Quick');
  await fresh.page.click('.go');
  await fresh.page.waitForTimeout(2500);
  assert.deepEqual(fresh.ctx.sent, []);
  await fresh.ctx.close();
});

await check('speech the listener skipped is sent once more and lands in its place', async () => {
  const skip = await open();
  await skip.page.evaluate(() => localStorage.setItem('hearsage:pass', 'KEY-ONE-0001'));
  await skip.page.setInputFiles('#file', SAMPLE);
  const n = heard.length;
  lazy = 1;
  await skip.page.click('.listeners .on-server');
  await skip.page.click('text=Send the sound and write the captions');
  await phase(skip.page, 'editing');
  assert.equal(heard.length, n + 2, 'not heard again');
  assert.ok(heard[n + 1].bytes < heard[n].bytes, 'sent more than the part it skipped');
  assert.equal(heard[n + 1].language, 'tl');
  const text = (await skip.page.$$eval('.cue textarea', (all) => all.map((t) => t.value))).join(' ');
  const order = [...text.matchAll(/word(\d+)x(\d+)/g)].map((m) => +m[1] * 1000 + +m[2]);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(order.some((o) => o >= (n + 2) * 1000), 'the second listen was lost');
  await skip.ctx.close();
});

await check('a long recording goes a few pieces at a time and stays in order', async () => {
  const long = await open();
  await long.page.evaluate(() => localStorage.setItem('hearsage:pass', 'KEY-ONE-0001'));
  // MP3 files can be laid end to end.
  writeFileSync(`${OUT}/long.mp3`, Buffer.concat(Array(14).fill(readFileSync('tests/fixtures/voice.mp3'))));
  const n = heard.length;
  slow = 300;
  await long.page.setInputFiles('#file', `${OUT}/long.mp3`);
  await long.page.click('.listeners .on-server');
  await long.page.click('text=Send the sound and write the captions');
  await phase(long.page, 'editing');
  slow = 0;
  const calls = heard.slice(n);
  assert.ok(calls.length >= 4, `${calls.length} pieces`);
  assert.equal(calls[0].language, undefined);
  assert.ok(calls.slice(1).every((c) => c.language === 'tl'), 'the language was not settled by the first piece');
  const times = await long.page.$$eval('.cue', (all) => all.map((c) => [...c.querySelectorAll('.time')].map((i) => i.value.split(':').reduce((a, b) => a * 60 + +b, 0))));
  times.forEach(([a], i) => assert.ok(!i || a >= times[i - 1][0], 'captions out of order'));
  await long.ctx.close();
});

await check('running out partway keeps the captions so far', async () => {
  await sell('KEY-RUNOUT-01');
  sql(`UPDATE passes SET used_ms = limit_ms - 40000 WHERE payment_id = 'pay_KEY-RUNOUT-01'`);
  const out = await open();
  await out.page.evaluate(() => localStorage.setItem('hearsage:pass', 'KEY-RUNOUT-01'));
  await out.page.setInputFiles('#file', `${OUT}/long.mp3`);
  await out.page.click('.listeners .on-server');
  await out.page.click('text=Send the sound and write the captions');
  await phase(out.page, 'editing');
  assert.ok(await out.page.isVisible('text=no hours left. The captions so far are here.'));
  assert.ok((await out.page.$$('.cue')).length > 0);
  await out.ctx.close();
});

await check('phone: no pass, a wrong key, a right key', async () => {
  const phone = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = phone.page;
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'landing scrolls sideways');
  await p.locator('#price').screenshot({ path: `${OUT}/fast-price-phone.png` });
  await p.locator('#languages').screenshot({ path: `${OUT}/fast-table-phone.png` });
  await p.setInputFiles('#file', SAMPLE);
  await p.tap('.listeners .on-server');
  assert.equal(await p.isVisible('text=Send the sound'), false);
  await p.fill('#pass-key', 'WRONG-KEY-123');
  await p.tap('.pass form .btn');
  await p.waitForSelector('text=That key doesn’t work');
  await p.screenshot({ path: `${OUT}/fast-setup-phone.png`, fullPage: true });
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'setup scrolls sideways');
  await p.fill('#pass-key', ' KEY-ONE-0001 ');
  await p.tap('.pass form .btn');
  await p.tap('text=Send the sound and write the captions');
  await phase(p, 'editing');
  assert.deepEqual(phone.ctx.errors, []);
  await phone.ctx.close();
});

await check('the page about the pass opens', async () => {
  await page.goto(`${URL_}/fast-pass`);
  assert.ok(await page.isVisible('text=What happens to your recording'));
  assert.ok(await page.isVisible('text=for all of it back'));
  await page.screenshot({ path: `${OUT}/fast-about.png`, fullPage: true });
  assert.deepEqual(ctx.errors, []);
});

await check('closed: every door is shut, and refunds still count', async () => {
  const shut = { 'X-Test-Closed': '1' };
  const n = heard.length;
  assert.equal((await fetch(`${URL_}/api/pass`, { headers: { ...shut, Authorization: 'Bearer KEY-ONE-0001' } })).status, 404);
  assert.equal((await fetch(`${URL_}/api/listen`, { method: 'POST', body: wav(2), headers: { ...shut, Authorization: 'Bearer KEY-ONE-0001' } })).status, 404);
  assert.equal((await fetch(`${URL_}/api/buy`, { method: 'POST', headers: { ...shut, Origin: URL_ } })).status, 404);
  assert.equal((await fetch(`${URL_}/api/paid`, { method: 'POST', body: '{}', headers: shut })).status, 401, 'refunds would be lost');
  assert.equal(heard.length, n);
});

await check('no sound or words in the server’s log', async () => {
  assert.equal(/word\d+x\d/.test(log), false);
  assert.equal(/KEY-/.test(log), false, 'a key was logged');
});

await browser.close();
process.kill(-server.pid);
fake.close();
rmSync(state, { recursive: true, force: true });
console.log(failed ? `${failed} failed` : 'All good');
process.exit(failed ? 1 : 0);

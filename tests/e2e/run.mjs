/**
 * Drives the built site in a real Chrome, start to finish.
 *
 *   CHROME_PATH=/path/to/chrome npm run test:e2e
 *
 * The speech model comes from Hugging Face, as it does for visitors. Set MODEL_DIR to a folder
 * holding whisper-base_timestamped/ (and whisper-small_timestamped/) to run without a network.
 */
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serveModels } from './models.mjs';

const OUT = 'test-results';
mkdirSync(OUT, { recursive: true });
const server = await preview({ preview: { port: 4199, strictPort: true }, logLevel: 'error' });
const URL_ = 'http://localhost:4199/';
const models = process.env.MODEL_DIR ? await serveModels(process.env.MODEL_DIR) : null;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', ...(models?.args ?? [])],
});

const silence = (seconds, noise = 0) => {
  const n = 16000 * seconds;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round((Math.random() - 0.5) * noise), 44 + i * 2);
  return b;
};
const file = (name, buffer, mimeType = '') => ({ name, mimeType, buffer });
const SAMPLE = 'public/sample/hello-from-hearsage.mp4';

async function context(options = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...options });
  ctx.hosts = new Set();
  ctx.errors = [];
  ctx.on('request', (r) => r.url().startsWith('http') && ctx.hosts.add(new URL(r.url()).host));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => ctx.errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && ctx.errors.push(m.text()));
  await page.goto(URL_);
  return { ctx, page };
}

const phase = (page, name, timeout = 150_000) => page.waitForSelector(`.studio[data-phase=${name}]`, { timeout });
const texts = (page) => page.$$eval('.cue textarea', (all) => all.map((t) => t.value));
const download = async (page, act) => {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), act()]);
  const path = join(OUT, d.suggestedFilename());
  await d.saveAs(path);
  return path;
};

const only = process.argv.slice(2);
let failed = 0;
async function check(name, run) {
  if (only.length && !only.some((o) => name.includes(o))) return;
  const t = Date.now();
  try {
    await run();
    console.log(`ok    ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n      ${e.stack?.split('\n').slice(0, 6).join('\n      ')}`);
  }
}

// One visitor, so the model downloads once and later checks prove it stays saved.
const desk = await context();
const { page } = desk;

await check('landing talks to nobody else and is isolated', async () => {
  await page.waitForTimeout(500);
  assert.deepEqual([...desk.ctx.hosts], ['localhost:4199']);
  assert.equal(await page.evaluate(() => crossOriginIsolated), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

await check('video: listens, captions, edits, downloads', async () => {
  await page.setInputFiles('#file', SAMPLE);
  await phase(page, 'setup');
  await page.click('.listeners >> text=Quick');
  await page.click('.go');
  await phase(page, 'listening');
  await phase(page, 'editing');
  const said = (await texts(page)).join(' ').toLowerCase();
  for (const word of ['voice note', 'lecture', 'every word', 'never leaves this device']) assert.ok(said.includes(word), `missing “${word}” in: ${said}`);
  const times = await page.$$eval('.cue', (all) => all.map((c) => [...c.querySelectorAll('.time')].map((i) => i.value.split(':').reduce((a, b) => a * 60 + +b, 0))));
  times.forEach(([a, b], i) => assert.ok(b > a && (!i || a >= times[i - 1][1] - 0.11), `times out of order at ${i + 1}: ${times}`));
  // The voice starts half a second in and stops before the end.
  assert.ok(times[0][0] > 0.2 && times[0][0] < 1.6, `starts at ${times[0][0]}`);
  assert.ok(times.at(-1)[1] < 21, `ends at ${times.at(-1)[1]}`);

  const count = times.length;
  const first = page.locator('.cue textarea').first();
  await first.fill('Hi! I’m the hare from Hearsage.');
  await first.press('Home');
  for (let i = 0; i < 4; i++) await first.press('ArrowRight');
  await first.press('Enter');
  assert.deepEqual((await texts(page)).slice(0, 2), ['Hi!', 'I’m the hare from Hearsage.']);
  await page.locator('.cue textarea').nth(1).press('Backspace');
  assert.equal((await texts(page))[0], 'Hi! I’m the hare from Hearsage.');
  await page.click('[aria-label=Undo]');
  assert.equal((await texts(page)).length, count + 1);
  await page.click('[aria-label=Redo]');
  assert.equal((await texts(page)).length, count);

  await page.click('[aria-label="Get captions"]');
  const srt = readFileSync(await download(page, () => page.click('.formats button:has-text(".srt")')), 'utf8');
  assert.match(srt, /^1\n00:00:0\d,\d{3} --> 00:00:0\d,\d{3}\nHi! I’m the hare from\s+Hearsage\.\n\n2\n/);
  for (const [ext, start] of [['vtt', /^WEBVTT/], ['ass', /^\[Script Info\]/], ['txt', /^Hi! I’m the hare/], ['json', /^\{/]]) {
    assert.match(readFileSync(await download(page, () => page.click(`.formats button:has-text(".${ext}")`)), 'utf8'), start);
  }
});

await check('video: writes a copy with captions on it', async () => {
  const path = await download(page, () => page.click('text=Download the captioned video'));
  assert.ok(statSync(path).size > 100_000);
  const type = path.endsWith('mp4') ? 'video/mp4' : 'video/webm';
  // Play both and compare: the picture must differ where the caption sits, and match elsewhere.
  const probe = async (src, mime) =>
    page.evaluate(async ([b64, mime]) => {
      const v = document.createElement('video');
      v.src = URL.createObjectURL(await (await fetch(`data:${mime};base64,${b64}`)).blob());
      v.muted = true;
      await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('unplayable')); });
      v.currentTime = 2;
      await new Promise((ok) => (v.onseeked = ok));
      const c = new OffscreenCanvas(v.videoWidth, v.videoHeight).getContext('2d', { willReadFrequently: true });
      c.drawImage(v, 0, 0);
      const mean = (y0, y1) => { const d = c.getImageData(v.videoWidth * 0.3, v.videoHeight * y0, v.videoWidth * 0.4, v.videoHeight * (y1 - y0)).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; };
      const whites = (y0, y1) => { const d = c.getImageData(0, v.videoHeight * y0, v.videoWidth, v.videoHeight * (y1 - y0)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 225 && d[i + 1] > 225 && d[i + 2] > 225) n++; return n; };
      return { w: v.videoWidth, h: v.videoHeight, d: v.duration, high: mean(0.02, 0.1), white: whites(0.8, 0.96) };
    }, [readFileSync(src).toString('base64'), mime]);
  const before = await probe(SAMPLE, 'video/mp4');
  const after = await probe(path, type);
  assert.deepEqual([after.w, after.h], [before.w, before.h]);
  assert.ok(Math.abs(after.d - before.d) < 0.3, `length ${after.d} vs ${before.d}`);
  assert.ok(Math.abs(after.high - before.high) < 6, 'top of the picture changed');
  assert.ok(before.white < 50 && after.white > 2000, `no caption found: ${before.white} vs ${after.white} white pixels`);
  await page.click('[aria-label=Close]');
  await page.screenshot({ path: `${OUT}/editor.png` });
});

await check('comes back to saved work', async () => {
  await page.reload();
  await page.setInputFiles('#file', SAMPLE);
  await page.click('text=Open them');
  await phase(page, 'editing');
  assert.equal((await texts(page))[0], 'Hi! I’m the hare from Hearsage.');
});

await check('audio, offline: the model stays saved', async () => {
  await page.reload();
  desk.ctx.hosts.clear();
  await page.setInputFiles('#file', 'tests/fixtures/voice-note.ogg');
  await page.waitForSelector('text=Saved on this device');
  await page.click('.listeners >> text=Quick');
  await page.click('.go');
  await phase(page, 'editing');
  assert.ok((await texts(page)).join(' ').toLowerCase().includes('voice note'));
  assert.equal(await page.getAttribute('.stage', 'data-kind'), 'audio');
  assert.deepEqual([...desk.ctx.hosts], ['localhost:4199'], 'the model was downloaded again');
});

await check('no speech is said plainly', async () => {
  await page.goto(URL_);
  await page.setInputFiles('#file', file('quiet-room.wav', silence(8, 90), 'audio/wav'));
  await page.click('.listeners >> text=Quick');
  await page.click('.go');
  await phase(page, 'silent');
  await page.screenshot({ path: `${OUT}/silent.png` });
});

await check('a wrong file is turned away', async () => {
  await page.goto(URL_);
  await page.setInputFiles('#file', file('notes.txt', Buffer.from('These are not the sounds you are looking for. '.repeat(50)), 'text/plain'));
  await page.click('.go');
  await phase(page, 'failed');
  assert.ok(await page.isVisible('text=can’t open that kind of file'));
});

await check('cancel goes back, and it can start again', async () => {
  await page.goto(URL_);
  await page.setInputFiles('#file', 'tests/fixtures/voice.mp3');
  await page.click('.listeners >> text=Quick');
  await page.click('.go');
  await page.click('text=Cancel');
  await phase(page, 'setup');
  await page.click('.go');
  await phase(page, 'editing');
  assert.ok((await texts(page)).length > 1);
});

await check('desktop ran clean', async () => {
  const real = desk.ctx.errors.filter((e) => !/InputDisposed|UnsupportedInputFormat|cant-read|EncodingError|Failed to load module script|dynamically imported/.test(e));
  assert.deepEqual(real, []);
  writeFileSync(`${OUT}/hosts.txt`, [...desk.ctx.hosts].join('\n'));
});

await check('phone: whole trip', async () => {
  const phone = await context({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const p = phone.page;
  await p.waitForTimeout(600);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'landing scrolls sideways');
  await p.screenshot({ path: `${OUT}/phone-landing.png` });
  await p.tap('#try');
  await phase(p, 'editing');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'studio scrolls sideways');
  await p.tap('.play');
  await p.waitForTimeout(1500);
  await p.screenshot({ path: `${OUT}/phone-editor.png` });
  await p.tap('.play');
  await p.locator('.cue textarea').nth(1).tap();
  await p.tap('.cue[data-index="1"] >> text=Join next');
  await p.tap('[aria-label="Get captions"]');
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${OUT}/phone-export.png` });
  assert.match(readFileSync(await download(p, () => p.tap('.formats button:has-text(".srt")')), 'utf8'), /^1\n00:00/);
  assert.deepEqual(phone.ctx.errors, []);
});

await browser.close();
await server.close();
models?.close();
console.log(failed ? `${failed} failed` : 'All good');
process.exit(failed ? 1 : 0);

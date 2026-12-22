/** The transcript: files, copying, printing, sharing, and the page a shared link opens. Needs no speech model. */
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'test-results';
mkdirSync(OUT, { recursive: true });
const server = await preview({ preview: { port: 4195, strictPort: true }, logLevel: 'error' });
const URL_ = 'http://localhost:4195/';
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const SAMPLE = 'public/sample/hello-from-hearsage.mp4';
const EVIL = '<img src=x onerror="document.title=\'owned\'"> & <b>bold</b>';
const cues = [[0.5, 3, 'Hi! I’m the hare from Hearsage.'], [3, 6, 'Big ears, tiny notebook.'], [9, 12, 'Kumusta? Salamat sa pakikinig.'], [12, 15, EVIL]].map(([start, end, text], i) => ({ id: `c${i}`, start, end, text, words: [] }));

const errors = [];
async function visitor(options = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...options });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: URL_ });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return page;
}
/** Opens the editor on captions this browser already has. */
async function edit(page) {
  await page.goto(URL_);
  const { size } = await import('node:fs').then((fs) => fs.statSync(SAMPLE));
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [`hearsage:work:hello-from-hearsage.mp4:${size}`, JSON.stringify({ cues, language: 'en', shape: 'standard', look: 'broadcast', at: Date.now() })]);
  await page.setInputFiles('#file', SAMPLE);
  await page.click('text=Open them');
  await page.waitForSelector('.studio[data-phase=editing]');
}
const save = async (page, click) => {
  const [d] = await Promise.all([page.waitForEvent('download'), click()]);
  await d.saveAs(join(OUT, d.suggestedFilename()));
  return join(OUT, d.suggestedFilename());
};
const clip = (page) => page.evaluate(() => navigator.clipboard.readText());
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

let failed = 0;
async function check(name, run) {
  const t = Date.now();
  try {
    await run();
    console.log(`ok    ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n      ${e.stack?.split('\n').slice(0, 6).join('\n      ')}`);
  }
}

const page = await visitor();
let link = '';
await check('reads as paragraphs, with times when asked', async () => {
  await edit(page);
  await page.click('.bar >> text=Transcript');
  assert.deepEqual(await page.$$eval('.transcript-page p', (all) => all.map((p) => p.textContent)), ['Hi! I’m the hare from Hearsage. Big ears, tiny notebook.', `Kumusta? Salamat sa pakikinig. ${EVIL}`]);
  await page.check('.transcript .check input');
  assert.deepEqual(await page.$$eval('.transcript-page time', (all) => all.map((p) => p.textContent)), ['0:00', '0:09']);
  await page.screenshot({ path: `${OUT}/transcript.png` });
});
await check('downloads as text and Word, under the title given', async () => {
  await page.fill('.transcript-set input >> nth=0', 'Hare: hello / kumusta');
  const txt = await save(page, () => page.click('.transcript >> text="Text"'));
  assert.equal(txt, join(OUT, 'Hare hello kumusta.txt'));
  assert.match(readFileSync(txt, 'utf8'), /^\ufeff\[0:00\] Hi! I’m the hare from Hearsage\. Big ears, tiny notebook\.\n\n\[0:09\] Kumusta\?/);
  const docx = await save(page, () => page.click('.transcript >> text="Word"'));
  assert.equal(readFileSync(docx).toString('latin1', 0, 2), 'PK');
});
await check('copies the text and a link', async () => {
  await page.uncheck('.transcript .check input');
  await page.click('.transcript >> text="Copy text"');
  assert.match(await clip(page), /^Hi! I’m the hare from Hearsage\. Big ears, tiny notebook\.\n\nKumusta\?/);
  await page.click('.transcript >> text="Copy link"');
  await page.waitForSelector('text=Link copied.');
  link = await clip(page);
  assert.ok(link.startsWith(`${URL_}read#1`), link);
  await page.screenshot({ path: `${OUT}/transcript-link.png` });
  await page.fill('.transcript-set input >> nth=0', 'Another title');
  assert.equal(await page.isVisible('.transcript-link'), false, 'an old link stayed after a change');
});
await check('prints only the transcript', async () => {
  await page.evaluate(() => (window.print = () => {}));
  await page.click('.transcript >> text="Print or PDF"');
  await page.emulateMedia({ media: 'print' });
  const seen = await page.evaluate(() => [...document.body.children].filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.id));
  assert.deepEqual(seen, ['print']);
  await page.pdf({ path: `${OUT}/transcript.pdf` });
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => dispatchEvent(new Event('afterprint')));
  assert.equal(await page.$('#print'), null);
  assert.match(await page.title(), /hello-from-hearsage/);
});
await check('the link opens for someone else, as plain words, with nothing sent', async () => {
  const other = await visitor();
  const asked = [];
  other.on('request', (r) => asked.push(r.url()));
  await other.goto(link);
  await other.waitForSelector('#reader:not([hidden])');
  assert.equal(await other.textContent('h1#title'), 'Hare: hello / kumusta');
  assert.equal((await other.$$('#words p')).length, 2);
  assert.ok((await other.textContent('#words')).includes(EVIL));
  assert.equal(await other.$('#words img, #words b'), null);
  assert.equal(await other.title(), 'Hare: hello / kumusta · Hearsage');
  assert.ok(asked.every((u) => u.startsWith(URL_) || u.startsWith('data:')), `asked ${asked}`);
  await other.check('#times');
  assert.equal(await other.textContent('#words time >> nth=1'), '0:09');
  await save(other, () => other.click('#word'));
  await other.click('#copy');
  assert.match(await clip(other), /^\[0:00\] Hi!/);
  assert.equal(await fits(other), true);
  await other.screenshot({ path: `${OUT}/read.png`, fullPage: true });
  await other.goto(link.slice(0, -20));
  await other.waitForSelector('text=This link is cut short');
  await other.goto(`${URL_}read`);
  await other.waitForSelector('text=This link is cut short');
});
await check('phone: the buttons fit, and Share opens the share sheet', async () => {
  const phone = await visitor({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await phone.addInitScript(() => (navigator.share = async (d) => void (window.shared = d)));
  await edit(phone);
  assert.equal(await fits(phone), true, 'editor scrolls sideways');
  const bar = await phone.locator('.bar').boundingBox();
  for (const b of await phone.locator('.bar button').all()) {
    const box = await b.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 360 && box.y + box.height <= bar.y + bar.height, 'a button is out of the bar');
  }
  await phone.screenshot({ path: `${OUT}/phone-bar.png` });
  await phone.tap('.bar >> text=Transcript');
  await phone.waitForTimeout(200);
  await phone.screenshot({ path: `${OUT}/phone-transcript.png` });
  await phone.tap('.transcript >> text="Share" >> nth=-1');
  await phone.waitForFunction(() => window.shared);
  assert.match(await phone.evaluate(() => window.shared.text), /^Hi! I’m the hare/);
  await phone.goto(link);
  await phone.waitForSelector('#reader:not([hidden])');
  assert.equal(await fits(phone), true, 'the shared page scrolls sideways');
  await phone.screenshot({ path: `${OUT}/phone-read.png` });
});
await check('ran clean', async () => assert.deepEqual(errors, []));

await browser.close();
await server.close();
console.log(failed ? `${failed} failed` : 'All good');
process.exit(failed ? 1 : 0);

/** The site while passes can be seen and used but not bought. Builds it, then looks at it in a real browser. */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const EMAIL = 'hello@example.com';
const OUT = 'test-results';
mkdirSync(OUT, { recursive: true });
const build = (env) => spawnSync('npx', ['vite', 'build'], { env: { ...process.env, ...env }, encoding: 'utf8' });
assert.notEqual(build({ VITE_FAST_PASS: 'show', CONTACT_EMAIL: '' }).status, 0, 'built without an address for buyers');
const made = build({ VITE_FAST_PASS: 'show', CONTACT_EMAIL: EMAIL });
assert.equal(made.status, 0, made.stderr);

const server = spawn('npx', ['vite', 'preview', '--port', '4196', '--strictPort'], { env: { ...process.env, VITE_FAST_PASS: 'show', CONTACT_EMAIL: EMAIL }, detached: true, stdio: 'ignore' });
const at = 'http://localhost:4196';
for (let i = 0; !(await fetch(at).then((r) => r.ok, () => false)); i++) {
  assert.ok(i < 60, 'the server did not start');
  await new Promise((ok) => setTimeout(ok, 300));
}
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });
let failed = 0;
for (const [name, options] of Object.entries({ desktop: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } })) {
  const page = await (await browser.newContext(options)).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  try {
    await page.goto(at);
    assert.equal(await page.$('#buy'), null, 'something to buy');
    assert.ok(await page.isVisible('#price >> text=$7'));
    assert.ok(await page.isVisible('#price >> text=You can’t buy a pass yet'));
    await page.locator('#price').screenshot({ path: `${OUT}/show-price-${name}.png` });
    for (const path of ['terms', 'privacy', 'refunds', 'contact']) {
      await page.goto(at);
      await page.click(`.policies >> text=${path[0].toUpperCase() + path.slice(1)}`);
      await page.waitForURL(`**/${path}`);
      const text = await page.innerText('body');
      assert.ok(text.includes(EMAIL), `${path} has no address`);
      assert.equal(/<!--|%\w+%|Dodo/.test(await page.content()), false, `${path} has leftovers`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${path} scrolls sideways`);
      await page.screenshot({ path: `${OUT}/show-${path}-${name}.png`, fullPage: true });
    }
    await page.goto(at);
    await page.setInputFiles('#file', 'public/sample/hello-from-hearsage.mp4');
    await page.click('.listeners .on-server');
    await page.waitForSelector('text=You can’t buy a pass yet. If you have a key, paste it here.');
    assert.equal(await page.isVisible('text=Get a pass'), false);
    await page.screenshot({ path: `${OUT}/show-setup-${name}.png`, fullPage: true });
    assert.deepEqual(errors, []);
    console.log(`ok    ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}\n${e.stack}\n${errors.join('\n')}`);
  }
}
await browser.close();
process.kill(-server.pid);
process.exit(failed ? 1 : 0);

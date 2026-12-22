/** Makes the favicon, touch icon and share picture. Needs CHROME_PATH. */
import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync } from 'node:fs';
import { hareSvg } from '../src/landing/hare.ts';

const css = `.leaf{fill:#5E8A55;stroke:#0B110D;stroke-width:9;stroke-linejoin:round}.veins{fill:none;stroke:#BFD9B0;stroke-width:3}.rib{fill:none;stroke:#DDEBD3;stroke-width:9;stroke-linecap:round}.head{fill:#0B110D}.eye ellipse{fill:#FFE45C}.pupil{fill:#0B110D}.nose{fill:#F0532D}.teeth{fill:#fff}.gap{stroke:#0B110D;stroke-width:3}.mouth,.whiskers path{fill:none;stroke:#fff;stroke-width:6;stroke-linecap:round}`;
const icon = hareSvg.replace('viewBox="0 0 340 500" aria-hidden="true"', 'xmlns="http://www.w3.org/2000/svg" viewBox="-80 -4 500 500"').replace(/(<svg[^>]*>)/, `$1<style>${css}</style>`);
writeFileSync('public/favicon.svg', icon);

const font = readFileSync('node_modules/@fontsource/dela-gothic-one/files/dela-gothic-one-latin-400-normal.woff2').toString('base64');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] });
const shoot = async (w, h, html, path, transparent) => {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.setContent(`<style>*{margin:0;box-sizing:border-box}@font-face{font-family:D;src:url(data:font/woff2;base64,${font})}body{width:${w}px;height:${h}px;overflow:hidden}</style>${html}`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path, omitBackground: transparent });
  await page.close();
};
await shoot(32, 32, icon.replace('<svg', '<svg width="32" height="32"'), 'public/favicon-32.png', true);
await shoot(180, 180, `<body style="background:#A9C29B;display:grid;place-items:center">${icon.replace('<svg', '<svg width="150" height="150"')}</body>`, 'public/apple-touch-icon.png');
await shoot(1200, 630, `<body style="background:#A9C29B;position:relative;font-family:D"><div style="position:absolute;left:70px;top:206px;font-size:62px;line-height:1.15"><div style="width:max-content;background:#0B110D;color:#fff;padding:8px 24px 12px">Drop a recording.</div><div style="width:max-content;background:#0B110D;color:#FFE45C;padding:8px 24px 12px">Read every word.</div><div style="margin-top:30px;font-size:36px">Hearsage by sage</div></div>${icon.replace('<svg', '<svg width="620" height="620" style="position:absolute;right:-70px;top:20px"')}</body>`, 'public/og.png');
await browser.close();

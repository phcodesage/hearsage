import { wrap, type Cue } from './cues';
import type { Look } from './look';

export const CAPTION_FONT = '"Atkinson Hyperlegible Next Variable", "Atkinson Hyperlegible Next", Arial, sans-serif';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Paints one caption. The preview and the exported video both use this, so they match. */
export function drawCaption(ctx: Ctx, w: number, h: number, cue: Cue, time: number, look: Look, line: number) {
  const shown = look.upper ? cue.text.toLocaleUpperCase() : cue.text;
  if (!shown.trim()) return;
  const short = Math.min(w, h);
  let px = short * look.size;
  let rows = wrap(shown, line).split('\n');
  const font = (size: number) => `800 ${size}px ${CAPTION_FONT}`;
  ctx.save();
  ctx.font = font(px);
  const room = w * 0.88;
  const widest = () => Math.max(...rows.map((r) => ctx.measureText(r).width));
  if (widest() > room) {
    // Narrow pictures get more, shorter lines before the letters shrink.
    const fit = Math.max(8, Math.floor((line * room) / widest()));
    rows = wrap(shown.replace(/\n/g, ' '), Math.max(fit, Math.max(...shown.split(/\s+/).map((t) => t.length)))).split('\n');
    if (widest() > room) {
      px *= room / widest();
      ctx.font = font(px);
    }
  }
  const lead = px * 1.32;
  const tall = rows.length * lead;
  const top = look.place === 'top' ? h * 0.07 : look.place === 'middle' ? h * 0.62 - tall / 2 : h * 0.93 - tall;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';

  const tokens = shown.split(/\s+/).filter(Boolean);
  const timed = look.active && cue.words.length === tokens.length;
  let index = 0;
  rows.forEach((row, r) => {
    const width = ctx.measureText(row).width;
    const x = (w - width) / 2;
    const y = top + lead * (r + 0.5);
    if (look.box) {
      ctx.globalAlpha = look.boxAlpha;
      ctx.fillStyle = look.box;
      ctx.fillRect(x - px * 0.34, y - lead / 2 - 0.5, width + px * 0.68, lead + 1);
      ctx.globalAlpha = 1;
    } else {
      ctx.lineWidth = px * 0.2;
      ctx.strokeStyle = '#0B110D';
      ctx.strokeText(row, x, y);
    }
    if (!timed) {
      ctx.fillStyle = look.ink;
      ctx.fillText(row, x, y);
      index += row.split(/\s+/).filter(Boolean).length;
      return;
    }
    let before = '';
    for (const token of row.split(/\s+/).filter(Boolean)) {
      const word = cue.words[index];
      const until = cue.words[index + 1]?.s ?? cue.end;
      const now = time >= word.s && time < Math.max(until, word.e);
      ctx.fillStyle = now ? look.active! : look.ink;
      ctx.fillText(token, x + ctx.measureText(before).width, y);
      before += `${token} `;
      index++;
    }
  });
  ctx.restore();
}

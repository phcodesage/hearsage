import './base.css';
import './landing/landing.css';
import { forgetModels } from './engine/client';
import { cueAt, SHAPES, type Cue } from './engine/cues';
import { CAPTION_FONT, drawCaption } from './engine/draw';
import { LOOKS } from './engine/look';
import sample from './landing/sample-cues.json';
import type { Choice } from './studio/Setup';
import { arriveFromCheckout, buyPass, SELLING } from './studio/pass';
import { clearSaved } from './studio/saved';

const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const landing = $('#landing');
const studio = $('#studio');
const picker = $<HTMLInputElement>('#file');

/* ------------------------------------------------------------ opening a file */

let close: (() => void) | null = null;
let scroll = 0;

async function open(file: File, instant?: Partial<Choice>) {
  $<HTMLVideoElement>('#show-stage video').pause();
  const { mount } = await import('./studio/mount');
  close?.();
  if (!landing.hidden) scroll = window.scrollY;
  landing.hidden = true;
  studio.hidden = false;
  window.scrollTo(0, 0);
  if (history.state !== 'studio') history.pushState('studio', '');
  close = mount(studio, file, instant, () => history.back());
}

function leave() {
  close?.();
  close = null;
  studio.hidden = true;
  landing.hidden = false;
  document.title = 'Hearsage: captions for any audio or video, in your browser';
  picker.value = '';
  window.scrollTo({ top: scroll, behavior: 'instant' });
}
addEventListener('popstate', () => close && leave());

picker.addEventListener('change', () => picker.files?.[0] && void open(picker.files[0]));

// The studio's code is only needed once someone picks a file.
picker.addEventListener('pointerenter', () => void import('./studio/mount'), { once: true });

$('#try').addEventListener('click', async (e) => {
  const b = e.currentTarget as HTMLButtonElement;
  b.disabled = true;
  try {
    const blob = await (await fetch('/sample/hello-from-hearsage.mp4')).blob();
    await open(new File([blob], 'Hello from Hearsage.mp4', { type: 'video/mp4', lastModified: 0 }), { model: 'quick', language: 'en' });
  } finally {
    b.disabled = false;
  }
});

let depth = 0;
const holdsFile = (e: DragEvent) => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => {
  if (!holdsFile(e)) return;
  depth++;
  document.body.classList.add('dragging');
});
addEventListener('dragleave', () => {
  depth = Math.max(0, depth - 1);
  if (!depth) document.body.classList.remove('dragging');
});
addEventListener('dragover', (e) => holdsFile(e) && e.preventDefault());
addEventListener('drop', (e) => {
  if (!holdsFile(e)) return;
  e.preventDefault();
  depth = 0;
  document.body.classList.remove('dragging');
  const file = e.dataTransfer!.files[0];
  if (!file) return;
  // Work in the studio is saved as you go, but an accidental drop shouldn't sweep it off the screen.
  if (close && !confirm('Leave these captions and open the new file? They stay saved in this browser.')) return;
  void open(file);
});

/* ---------------------------------------------------------------- the hare */

const den = $('.den');
addEventListener('pointermove', (e) => {
  if (landing.hidden) return;
  const r = $('.den .face').getBoundingClientRect();
  const reach = (v: number, span: number) => Math.max(-1, Math.min(1, v / span)).toFixed(2);
  den.style.setProperty('--look-x', reach(e.clientX - r.left - r.width / 2, innerWidth / 2));
  den.style.setProperty('--look-y', reach(e.clientY - r.top - r.height / 2, innerHeight / 2));
}, { passive: true });

/* ---------------------------------------------------- the page's own captions */

const cc = $('#cc');
const ccText = $('#cc-text');
const ccToggle = $('#cc-toggle');
const showCc = (on: boolean) => {
  cc.toggleAttribute('data-off', !on);
  ccToggle.setAttribute('aria-pressed', String(on));
};
showCc(localStorage.getItem('hearsage:cc') !== 'off');
ccToggle.addEventListener('click', () => {
  const on = cc.hasAttribute('data-off');
  showCc(on);
  localStorage.setItem('hearsage:cc', on ? 'on' : 'off');
});
const watch = new IntersectionObserver(
  (seen) => {
    for (const s of seen) if (s.isIntersecting) ccText.textContent = `[${(s.target as HTMLElement).dataset.cc}]`;
  },
  { rootMargin: '-55% 0px -44% 0px' },
);
document.querySelectorAll('[data-cc]').forEach((s) => watch.observe(s));

/* ---------------------------------------------------------------- the clip */

const stage = $('#show-stage');
const clip = $<HTMLVideoElement>('#show-stage video');
const board = $<HTMLCanvasElement>('#show-stage canvas');
const cues = sample as Cue[];
let look = LOOKS[0];
const paint = () => {
  const w = Math.round(board.clientWidth * Math.min(2, devicePixelRatio || 1));
  const h = Math.round((w * 9) / 16);
  if (!w) return;
  if (board.width !== w) [board.width, board.height] = [w, h];
  const ctx = board.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);
  const t = clip.currentTime || 2;
  const i = cueAt(cues, t);
  if (i >= 0) drawCaption(ctx, w, h, cues[i], t, look, SHAPES.standard.line);
};
for (const l of LOOKS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = l.name;
  b.setAttribute('aria-pressed', String(l === look));
  b.onclick = () => {
    look = l;
    $('#show-looks').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    paint();
  };
  $('#show-looks').append(b);
}
const loop = () => {
  paint();
  if (!clip.paused) requestAnimationFrame(loop);
};
const flip = () => (clip.paused ? void clip.play() : clip.pause());
$('.show-play').addEventListener('click', flip);
clip.addEventListener('click', flip);
clip.addEventListener('play', () => (stage.classList.add('playing'), loop()));
clip.addEventListener('pause', () => stage.classList.remove('playing'));
clip.addEventListener('ended', () => ((clip.currentTime = 0), paint()));
new ResizeObserver(paint).observe(board);
void document.fonts.load(`800 40px ${CAPTION_FONT}`).then(paint);

/* --------------------------------------------------------------- the Fast pass */

if (SELLING) {
  const note = document.createElement('p');
  note.className = 'arrived';
  note.setAttribute('role', 'status');
  note.hidden = true;
  document.body.append(note);
  for (const act of ['click', 'change', 'drop']) addEventListener(act, () => (note.hidden = true));
  void arriveFromCheckout((text) => {
    note.textContent = text;
    note.hidden = false;
  });
  const buy = $<HTMLButtonElement>('#buy');
  buy.addEventListener('click', async () => {
    buy.disabled = true;
    $('#buy-wrong').textContent = '';
    await buyPass();
    buy.disabled = false;
    $('#buy-wrong').textContent = 'The checkout didn’t open. Try again in a moment.';
  });
}

/* ------------------------------------------------------------------ footer */

$('#forget').addEventListener('click', async () => {
  await forgetModels();
  clearSaved();
  $('#forgot').textContent = 'Done. The speech model and saved captions are gone from this browser.';
});

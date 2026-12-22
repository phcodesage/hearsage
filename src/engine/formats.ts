import { cueId, wrap, type Cue, type Word } from './cues';
import { type Look } from './look';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function stamp(seconds: number, dot: ',' | '.' = ','): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${dot}${pad(ms % 1000, 3)}`;
}

/** Short clock for the editor: 1:02.5 */
export function clock(seconds: number, tenths = true): string {
  const t = Math.max(0, tenths ? Math.round(seconds * 10) / 10 : Math.floor(seconds));
  const h = Math.floor(t / 3600);
  const m = Math.floor(t / 60) % 60;
  const s = t % 60;
  const tail = tenths ? s.toFixed(1).padStart(4, '0') : pad(Math.floor(s));
  return h ? `${h}:${pad(m)}:${tail}` : `${m}:${tail}`;
}

/** Reads "1:02.5", "62.5", "00:01:02,500". Returns null when it isn't a time. */
export function parseClock(text: string): number | null {
  const clean = text.trim().replace(',', '.');
  if (!/^(\d+:){0,2}\d+(\.\d+)?$/.test(clean)) return null;
  return clean.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
}

export type Format = 'srt' | 'vtt' | 'ass' | 'txt' | 'json';

export const FORMATS: { id: Format; name: string; use: string; mime: string }[] = [
  { id: 'srt', name: 'SRT', use: 'YouTube, Facebook, CapCut, Premiere', mime: 'application/x-subrip' },
  { id: 'vtt', name: 'VTT', use: 'Websites and web players', mime: 'text/vtt' },
  { id: 'ass', name: 'ASS', use: 'Keeps the look you picked, for VLC and Aegisub', mime: 'text/x-ass' },
  { id: 'txt', name: 'TXT', use: 'Just the words', mime: 'text/plain' },
  { id: 'json', name: 'JSON', use: 'Every word with its time, for code', mime: 'application/json' },
];

const escapeVtt = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const visible = (cues: Cue[]) => cues.filter((c) => c.text.trim() && c.end > c.start);

function toAss(cues: Cue[], line: number, look: Look, size: { w: number; h: number }): string {
  const at = (s: number) => {
    const cs = Math.max(0, Math.round(s * 100));
    return `${Math.floor(cs / 360000)}:${pad(Math.floor(cs / 6000) % 60)}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`;
  };
  // ASS colours are &HAABBGGRR, where AA is transparency.
  const color = (hex: string, alpha = '00') => `&H${alpha}${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase();
  const px = Math.round(Math.min(size.w, size.h) * look.size);
  const align = look.place === 'top' ? 8 : look.place === 'middle' ? 5 : 2;
  const boxed = look.box !== null;
  const style = [
    'Hearsage', 'Arial', px, color(look.ink), color(look.active ?? look.ink),
    boxed ? color(look.box!) : color('#000000'), color('#000000', '80'),
    -1, 0, 0, 0, 100, 100, 0, 0, boxed ? 3 : 1, boxed ? Math.round(px * 0.18) : Math.max(1, Math.round(px * 0.09)), 0,
    align, Math.round(size.w * 0.06), Math.round(size.w * 0.06), Math.round(size.h * 0.08), 1,
  ].join(',');
  const body = visible(cues).map((c) => {
    const text = wrap(c.text, line).replace(/[{}]/g, '').replace(/\n/g, '\\N');
    return `Dialogue: 0,${at(c.start)},${at(c.end)},Hearsage,,0,0,0,,${text}`;
  });
  return [
    '[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${size.w}`, `PlayResY: ${size.h}`, 'WrapStyle: 2', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: ${style}`, '',
    '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text', ...body, '',
  ].join('\n');
}

export function render(
  format: Format,
  cues: Cue[],
  opts: { line: number; look: Look; size?: { w: number; h: number }; language?: string },
): string {
  const list = visible(cues);
  switch (format) {
    case 'srt':
      return list.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${wrap(c.text, opts.line)}\n`).join('\n');
    case 'vtt':
      return ['WEBVTT\n', ...list.map((c) => `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${escapeVtt(wrap(c.text, opts.line))}\n`)].join('\n');
    case 'ass':
      return toAss(cues, opts.line, opts.look, opts.size ?? { w: 1920, h: 1080 });
    case 'txt': {
      // A longer silence starts a new paragraph.
      let out = '';
      list.forEach((c, i) => {
        const gap = i ? c.start - list[i - 1].end : 0;
        out += (i ? (gap > 1.5 ? '\n\n' : ' ') : '') + c.text.replace(/\s+/g, ' ').trim();
      });
      return `${out}\n`;
    }
    case 'json': {
      const r = (n: number) => Math.round(n * 1000) / 1000;
      return `${JSON.stringify(
        {
          language: opts.language ?? null,
          captions: list.map((c) => ({
            start: r(c.start),
            end: r(c.end),
            text: c.text,
            words: c.words.map((w) => ({ text: w.t.trim(), start: r(w.s), end: r(w.e) })),
          })),
        },
        null,
        2,
      )}\n`;
    }
  }
}

/** Reads an SRT or VTT file so older captions can be fixed here too. */
export function parseCaptions(source: string): Cue[] {
  const cues: Cue[] = [];
  const time = String.raw`(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})`;
  const head = new RegExp(`${time}\\s*-->\\s*${time}`);
  const num = (h: string | undefined, m: string, s: string, f: string) => Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number(f.padEnd(3, '0')) / 1000;
  for (const block of source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const rows = block.split('\n');
    const i = rows.findIndex((r) => head.test(r));
    if (i < 0) continue;
    const m = rows[i].match(head)!;
    const start = num(m[1], m[2], m[3], m[4]);
    const end = num(m[5], m[6], m[7], m[8]);
    const text = rows.slice(i + 1).join('\n').replace(/<\/?(?:b|i|u|c|v|font|ruby|rt|lang|\d\d:)[^>]*>/gi, '').replace(/\{\\[^}]*\}/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
    if (!text || end <= start) continue;
    const tokens = text.split(/\s+/);
    const chars = tokens.reduce((a, t) => a + t.length + 1, 0);
    let at = start;
    const words: Word[] = tokens.map((t) => {
      const e = at + ((end - start) * (t.length + 1)) / chars;
      const w = { t: ` ${t}`, s: at, e };
      at = e;
      return w;
    });
    cues.push({ id: cueId(), start, end, text, words });
  }
  return cues.sort((a, b) => a.start - b.start);
}

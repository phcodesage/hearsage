/** The captions as something to read: paragraphs, files, and a link that carries the words itself. */
import type { Cue } from './cues';
import { clock } from './formats';

export type Paragraph = { at: number; text: string };
export type Transcript = { title: string; language: string; paragraphs: Paragraph[] };

const PAUSE = 1.5;
const LONG = 420;

/** A pause starts a new paragraph. So does the end of a sentence once a paragraph gets long. */
export function paragraphsFrom(cues: Cue[]): Paragraph[] {
  const out: Paragraph[] = [];
  let end = -Infinity;
  for (const c of cues) {
    const text = c.text.replace(/\s+/g, ' ').trim();
    if (!text || c.end <= c.start) continue;
    const last = out.at(-1);
    const full = last && last.text.length > LONG && /[.!?…。！？]["'”’)]*$/.test(last.text);
    if (!last || c.start - end > PAUSE || full) out.push({ at: c.start, text });
    else last.text += ` ${text}`;
    end = c.end;
  }
  return out;
}

export const toText = (t: Transcript, times: boolean) =>
  `${t.paragraphs.map((p) => (times ? `[${clock(p.at, false)}] ` : '') + p.text).join('\n\n')}\n`;

/** Keeps letters of every script, and drops what file systems refuse. */
export const fileName = (title: string) => title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '').slice(0, 120) || 'transcript';

/* ------------------------------------------------------------------- Word */

const xml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function crc32(bytes: Uint8Array): number {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** A plain ZIP with nothing squeezed, which is all a Word file needs. */
function zip(files: [string, string][]): Uint8Array<ArrayBuffer> {
  const encode = new TextEncoder();
  const parts: Uint8Array[] = [];
  const index: Uint8Array[] = [];
  let at = 0;
  for (const [path, body] of files) {
    const name = encode.encode(path);
    const data = encode.encode(body);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 0x0800, true); // names are UTF-8
    head.setUint16(12, 0x21, true); // 1 January 1980, so the same words always make the same file
    head.setUint32(14, crc32(data), true);
    head.setUint32(18, data.length, true);
    head.setUint32(22, data.length, true);
    head.setUint16(26, name.length, true);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    new Uint8Array(entry.buffer).set(new Uint8Array(head.buffer, 4, 26), 6);
    entry.setUint32(42, at, true);
    parts.push(new Uint8Array(head.buffer), name, data);
    index.push(new Uint8Array(entry.buffer), name);
    at += 30 + name.length + data.length;
  }
  const size = index.reduce((a, p) => a + p.length, 0);
  const tail = new DataView(new ArrayBuffer(22));
  tail.setUint32(0, 0x06054b50, true);
  tail.setUint16(8, files.length, true);
  tail.setUint16(10, files.length, true);
  tail.setUint32(12, size, true);
  tail.setUint32(16, at, true);
  const all = [...parts, ...index, new Uint8Array(tail.buffer)];
  const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0));
  let to = 0;
  for (const p of all) {
    out.set(p, to);
    to += p.length;
  }
  return out;
}

export function toWord(t: Transcript, times: boolean): Uint8Array<ArrayBuffer> {
  const run = (text: string, look = '') => `<w:r><w:rPr>${look}</w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
  const body = t.paragraphs.map((p) => `<w:p><w:pPr><w:spacing w:after="200" w:line="300" w:lineRule="auto"/></w:pPr>${times ? run(`${clock(p.at, false)}  `, '<w:color w:val="5E6B60"/>') : ''}${run(p.text)}</w:p>`);
  const start = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const office = 'http://schemas.openxmlformats.org';
  return zip([
    ['[Content_Types].xml', `${start}<Types xmlns="${office}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
    ['_rels/.rels', `${start}<Relationships xmlns="${office}/package/2006/relationships"><Relationship Id="r1" Type="${office}/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', `${start}<w:document xmlns:w="${office}/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:spacing w:after="320"/></w:pPr>${run(t.title, '<w:b/><w:sz w:val="36"/>')}</w:p>${body.join('')}<w:sectPr><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ]);
}

/* ------------------------------------------------------------------- link */

/** Past this, chat apps start cutting links off, and a file is the better way to send it. */
export const LINK_LIMIT = 30_000;
const UNPACK_LIMIT = 3_000_000;

export const canLink = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

async function drain(stream: ReadableStream<Uint8Array>, limit = Infinity): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      void reader.cancel().catch(() => {});
      throw new Error('too long');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Everything goes after the #, which browsers never send to a server. */
export async function toLink(t: Transcript, origin: string): Promise<string> {
  let last = 0;
  // Times as whole seconds since the one before, which squeezes well.
  const rows = t.paragraphs.map((p) => {
    const at = Math.max(last, Math.floor(p.at));
    const row = [at - last, p.text];
    last = at;
    return row;
  });
  const packed = await drain(new Blob([JSON.stringify([t.title, t.language, rows])]).stream().pipeThrough(new CompressionStream('deflate-raw')));
  let raw = '';
  for (const b of packed) raw += String.fromCharCode(b);
  return `${origin}/read#1${btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

/** Reads what toLink wrote. Anyone can write a link, so nothing in it is trusted to be the right shape. */
export async function fromLink(hash: string): Promise<Transcript | null> {
  try {
    const code = hash.replace(/^#/, '');
    if (code[0] !== '1') return null;
    const raw = atob(code.slice(1).replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const all = await drain(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')), UNPACK_LIMIT);
    const [title, language, rows] = JSON.parse(new TextDecoder().decode(all)) as [unknown, unknown, unknown];
    if (typeof title !== 'string' || !Array.isArray(rows)) return null;
    let at = 0;
    const paragraphs: Paragraph[] = [];
    for (const row of rows as unknown[]) {
      if (!Array.isArray(row) || typeof row[0] !== 'number' || typeof row[1] !== 'string') return null;
      at += Math.max(0, row[0]);
      paragraphs.push({ at, text: row[1] });
    }
    return paragraphs.length ? { title: title.slice(0, 200), language: typeof language === 'string' && /^[a-z]{2,3}$/.test(language) ? language : '', paragraphs } : null;
  } catch {
    return null;
  }
}

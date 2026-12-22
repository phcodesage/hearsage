import { describe, expect, it } from 'vitest';
import type { Cue } from '../src/engine/cues';
import { fileName, fromLink, paragraphsFrom, toLink, toText, toWord, type Transcript } from '../src/engine/transcript';

const cue = (start: number, end: number, text: string): Cue => ({ id: `${start}`, start, end, text, words: [] });
const t: Transcript = { title: 'Lola’s story: part 1', language: 'tl', paragraphs: [{ at: 0.4, text: 'Kumusta ka na?' }, { at: 65.9, text: 'Mabuti <b>naman</b> & "salamat" 🐇' }, { at: 3725, text: 'مرحبا' }] };

describe('transcript', () => {
  it('starts a paragraph at a pause, or at a sentence end once it is long', () => {
    expect(paragraphsFrom([cue(0, 1, 'One\ntwo'), cue(1.2, 2, 'three.'), cue(5, 6, 'Four.'), cue(6, 7, '  ')])).toEqual([{ at: 0, text: 'One two three.' }, { at: 5, text: 'Four.' }]);
    const long = Array.from({ length: 40 }, (_, i) => cue(i * 2, i * 2 + 2, `This is sentence number ${i}.`));
    const got = paragraphsFrom(long);
    expect(got.length).toBeGreaterThan(1);
    expect(got.map((p) => p.text).join(' ')).toBe(long.map((c) => c.text).join(' '));
    got.forEach((p) => expect(p.text.length).toBeLessThan(520));
  });
  it('writes text with and without times', () => {
    expect(toText(t, false)).toBe('Kumusta ka na?\n\nMabuti <b>naman</b> & "salamat" 🐇\n\nمرحبا\n');
    expect(toText(t, true)).toContain('[1:05] Mabuti');
    expect(toText(t, true)).toContain('[1:02:05] مرحبا');
  });
  it('makes safe file names in any script', () => {
    expect(fileName('a/b: "c"?')).toBe('a b c');
    expect(fileName('日本語のメモ')).toBe('日本語のメモ');
    expect(fileName('...')).toBe('transcript');
  });
  it('packs into a link and back', async () => {
    const link = await toLink(t, 'https://hearsage.test');
    expect(link).toMatch(/^https:\/\/hearsage\.test\/read#1[\w-]+$/);
    expect(await fromLink(new URL(link).hash)).toEqual({ ...t, paragraphs: [{ at: 0, text: t.paragraphs[0].text }, { at: 65, text: t.paragraphs[1].text }, { at: 3725, text: t.paragraphs[2].text }] });
  });
  it('turns away links that are cut, empty, odd or far too big', async () => {
    const { hash } = new URL(await toLink(t, 'https://hearsage.test'));
    for (const bad of ['', '#', '#2abc', '#1', '#1!!!', hash.slice(0, -12)]) expect(await fromLink(bad)).toBeNull();
    const bomb = new URL(await toLink({ ...t, paragraphs: [{ at: 0, text: 'a'.repeat(4_000_000) }] }, 'https://hearsage.test')).hash;
    expect(bomb.length).toBeLessThan(10_000);
    expect(await fromLink(bomb)).toBeNull();
  });
  it('squeezes an hour of talk to a size a link can hold', async () => {
    const words = 'ang mga tao ay pumunta sa palengke para bumili ng isda at gulay kahapon ng umaga bago umuwi sa bahay nila kasama si nanay'.split(' ');
    let seed = 7;
    const next = () => words[(seed = (seed * 48271) % 2147483647) % words.length];
    const hour = { ...t, paragraphs: Array.from({ length: 120 }, (_, i) => ({ at: i * 30, text: Array.from({ length: 70 }, next).join(' ') })) };
    expect((await toLink(hour, 'https://hearsage.test')).length).toBeLessThan(30_000);
  });
  it('writes a Word file whose parts are whole', () => {
    const file = Buffer.from(toWord(t, true));
    expect(file.readUInt32LE(0)).toBe(0x04034b50);
    expect(file.readUInt16LE(file.length - 22 + 10)).toBe(3);
    const text = file.toString('utf8');
    expect(text).toContain('Mabuti &lt;b&gt;naman&lt;/b&gt; &amp; "salamat" 🐇');
  });
});

import { describe, expect, it } from 'vitest';
import { cueAt, groupWords, mergeCues, retime, SHAPES, splitCue, wrap, type Word } from '../src/engine/cues';
import { clock, parseCaptions, parseClock, render, stamp } from '../src/engine/formats';
import { LOOKS } from '../src/engine/look';
import { packSpans, Resampler, skipped, spansFrom, unpack } from '../src/engine/sound';

const say = (text: string, start = 0, each = 0.3): Word[] =>
  text.split(' ').map((t, i) => ({ t: ` ${t}`, s: start + i * each, e: start + i * each + each * 0.9 }));

const LONG = 'We walked down to the river before sunrise, because the light there is soft and low. Nobody else was awake. It felt like the whole valley belonged to us, at least until the first boat came round the bend.';

describe('grouping', () => {
  for (const [name, shape] of Object.entries(SHAPES)) {
    it(`keeps ${name} captions inside their shape and in order`, () => {
      const cues = groupWords(say(LONG), shape, 60);
      expect(cues.map((c) => c.text).join(' ')).toBe(LONG);
      cues.forEach((c, i) => {
        const rows = wrap(c.text, shape.line).split('\n');
        expect(rows.length).toBeLessThanOrEqual(shape.lines);
        rows.forEach((r) => expect(r.length).toBeLessThanOrEqual(shape.line));
        expect(c.end).toBeGreaterThan(c.start);
        if (i) expect(c.start).toBeGreaterThanOrEqual(cues[i - 1].end);
      });
    });
  }
  it('starts a new caption after a pause', () => {
    const cues = groupWords([...say('one two three'), ...say('four five six', 5)], SHAPES.standard);
    expect(cues.map((c) => c.text)).toEqual(['one two three', 'four five six']);
    expect(cues[0].end).toBeLessThan(2);
  });
  it('survives broken word times', () => {
    const cues = groupWords([{ t: ' a', s: 2, e: 1 }, { t: ' b', s: NaN, e: NaN }, { t: ' c', s: 1, e: 3 }], SHAPES.standard, 10);
    cues.forEach((c) => expect(c.end).toBeGreaterThan(c.start));
    expect(cues.map((c) => c.text).join(' ')).toBe('a b c');
  });
  it('copes with nothing', () => expect(groupWords([], SHAPES.standard)).toEqual([]));
});

describe('editing', () => {
  const cue = groupWords(say('the quick brown fox jumps', 1), SHAPES.standard)[0];
  it('keeps the times of words that survive an edit', () => {
    const next = retime(cue, 'the very quick red fox jumps');
    expect(next.words).toHaveLength(6);
    expect(next.words[2].s).toBe(cue.words[1].s);
    expect(next.words[4].s).toBe(cue.words[3].s);
    next.words.forEach((w, i) => i && expect(w.s).toBeGreaterThanOrEqual(next.words[i - 1].s));
  });
  it('splits on the word that was said there, and merges back', () => {
    const [a, b] = splitCue(cue, 'the quick'.length)!;
    expect([a.text, b.text]).toEqual(['the quick', 'brown fox jumps']);
    expect(b.start).toBeCloseTo(cue.words[2].s);
    expect(mergeCues(a, b).text).toBe(cue.text);
  });
  it('refuses an empty half', () => expect(splitCue(cue, 0)).toBeNull());
  it('finds the caption at a moment', () => {
    const cues = groupWords([...say('one two'), ...say('three four', 5)], SHAPES.standard);
    expect([cueAt(cues, 0.1), cueAt(cues, 3.5), cueAt(cues, 5.1)]).toEqual([0, -1, 1]);
  });
});

describe('files', () => {
  const cues = groupWords([...say('Fish & chips <hot>, please.'), ...say('Salamat po!', 3661.5)], SHAPES.standard);
  const opts = { line: 37, look: LOOKS[0] };
  it('writes times past an hour', () => {
    expect(stamp(3661.5)).toBe('01:01:01,500');
    expect(stamp(1.9999, '.')).toBe('00:00:02.000');
    expect(clock(3661.55)).toBe('1:01:01.6');
    expect(clock(59.96)).toBe('1:00.0');
  });
  it('reads times people type', () => {
    expect(parseClock('1:02.5')).toBe(62.5);
    expect(parseClock('00:01:02,500')).toBe(62.5);
    expect(parseClock('soon')).toBeNull();
  });
  it('round-trips SRT and VTT', () => {
    for (const f of ['srt', 'vtt'] as const) {
      const back = parseCaptions(render(f, cues, opts));
      expect(back.map((c) => c.text)).toEqual(cues.map((c) => c.text));
      expect(back[1].start).toBeCloseTo(cues[1].start, 2);
    }
  });
  it('numbers SRT from 1 and starts VTT with its header', () => {
    expect(render('srt', cues, opts)).toMatch(/^1\n00:00:00,000 --> /);
    expect(render('vtt', cues, opts)).toMatch(/^WEBVTT\n\n00:00/);
    expect(render('vtt', cues, opts)).toContain('Fish &amp; chips &lt;hot&gt;');
  });
  it('writes ASS colours backwards, as ASS wants', () => {
    expect(render('ass', cues, { line: 37, look: LOOKS[1] })).toContain('&H005CE4FF');
  });
  it('leaves empty captions out', () => {
    expect(render('srt', [{ ...cues[0], text: ' ' }, cues[1]], opts)).toMatch(/^1\n01:01/);
    expect(JSON.parse(render('json', cues, opts)).captions).toHaveLength(2);
  });
});

describe('sound', () => {
  for (const rate of [48000, 44100, 22050, 8000, 16000]) {
    it(`resamples ${rate} Hz without changing pitch or length`, () => {
      const r = new Resampler(rate);
      const input = Float32Array.from({ length: rate }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / rate));
      const out: number[] = [];
      for (let i = 0; i < rate; i += 1024) out.push(...r.push(input.subarray(i, i + 1024), i + 1024 >= rate));
      expect(Math.abs(out.length - 16000)).toBeLessThan(40);
      let error = 0;
      for (let i = 200; i < 15600; i++) error = Math.max(error, Math.abs(out[i] - Math.sin((2 * Math.PI * 440 * i) / 16000)));
      expect(error).toBeLessThan(0.02);
    });
  }
  it('silences what 16 kHz can’t hold', () => {
    const out = new Resampler(48000).push(Float32Array.from({ length: 48000 }, (_, i) => Math.sin((2 * Math.PI * 11000 * i) / 48000)), true);
    expect(Math.max(...out.slice(100, -100))).toBeLessThan(0.02);
  });
  it('finds speech, splits long runs and maps times back', () => {
    const f = 0.032;
    const odds = new Float32Array(Math.round(100 / f));
    odds.fill(0.9, 2 / f, 5 / f);
    odds.fill(0.9, 20 / f, 80 / f);
    const spans = spansFrom(odds, f, 100);
    expect(spans[0].from).toBeCloseTo(1.82, 1);
    spans.forEach((s) => expect(s.to - s.from).toBeLessThanOrEqual(27.05));
    const packs = packSpans(spans);
    expect(packs.flat()).toEqual(spans);
    const pack = [{ from: 2, to: 4 }, { from: 10, to: 12 }];
    expect(unpack(pack, 1)).toBe(3);
    expect(unpack(pack, 2.5)).toBe(10.5);
    expect(unpack(pack, 2, true)).toBe(4);
  });
});

describe('skipped speech', () => {
  const words = [{ s: 0.2, e: 1 }, { s: 1.1, e: 3 }, { s: 8, e: 9 }];
  it('finds the holes at the start, inside and at the end', () => {
    expect(skipped(words, 20)).toEqual([{ from: 3, to: 8 }, { from: 9, to: 20 }]);
    expect(skipped([{ s: 5, e: 6 }], 7)).toEqual([{ from: 0, to: 5 }]);
  });
  it('leaves short pauses alone and takes a silent answer whole', () => {
    expect(skipped([{ s: 1.5, e: 3 }, { s: 4.5, e: 6 }], 7.5)).toEqual([]);
    expect(skipped([], 12)).toEqual([{ from: 0, to: 12 }]);
  });
});

# Hearsage

Captions for any audio or video, written on your own device. Drop a file, fix what it misheard, and take the captions with you.

![The Hearsage editor with a clip, its captions and the sound along the bottom](docs/editor.webp)

- **Opens** MP4, MOV, WebM, MKV, MP3, M4A, WAV, OGG, Opus, FLAC and AAC.
- **Writes** timed captions with [Whisper](https://github.com/openai/whisper), word by word, in about 100 languages. Filipino and Taglish included.
- **Edits** text, timing, splits and joins, with the sound underneath and full undo.
- **Saves** SRT, VTT, ASS, TXT and JSON, or a copy of the video with the captions painted on.
- **Reads** as a transcript you can download for Word or as text, print, save as PDF, copy, or send as a link. The words travel inside the link, after the `#`, so there's nothing to host.
- **Uploads nothing.** There is no server. The page's own security policy only lets it contact the site the speech model comes from.

By **sage** ([phcodesage](https://github.com/phcodesage)). If it helps you, [a tip on Ko-fi](https://ko-fi.com/phcodesage) or [Buy Me a Coffee](https://www.buymeacoffee.com/phcodesagep) keeps it going.

## Run it

```bash
npm install
npm run dev
```

The first time you caption something, the browser downloads the speech model you picked from Hugging Face (81 MB for Quick, 253 MB for Careful) and keeps it.

| Command | What it does |
|---|---|
| `npm run build` | Builds the site into `dist` |
| `npm run check` | Type check |
| `npm test` | Tests for caption grouping, editing, file formats and sound |
| `npm run test:transcript` | Tries the transcript's files, printing and links in a real Chrome. No model needed. Set `CHROME_PATH` |
| `npm run test:e2e` | Drives the built site in a real Chrome, model included. Set `CHROME_PATH` |
| `npm run art` | Redraws the hare, icons and share picture |

## Put it on Cloudflare Pages

In the Cloudflare dashboard, make a Pages project from this repository with:

| Setting | Value |
|---|---|
| Framework preset | None |
| Production branch | `main` |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Environment variable | `SITE_URL` = your address, such as `https://hearsage.pages.dev` |

Or, from a computer that is signed in to Cloudflare:

```bash
npm run build
npx wrangler pages deploy dist --project-name hearsage
```

`public/_headers` holds the headers the site needs. Two of them switch on shared memory, which lets the listener use more than one processor core. Any other static host works too if it can send the same headers. Without them everything still runs, only slower.

## How it works

```
file ─► sound at 16 kHz ─► find the speech ─► pack it into 28 s windows ─► Whisper
        mediabunny +        Silero VAD         silence is left out          │
        WebCodecs                                                 words with times
                                                                            │
   SRT, VTT, ASS, TXT, JSON, video ◄── you edit here ◄── captions grouped by pauses,
                                                          sentences and line length
```

| File | What it owns |
|---|---|
| `src/engine/listen.worker.ts` | Decoding, speech detection and Whisper, off the main thread |
| `src/engine/sound.ts` | Resampling, waveform, and mapping packed windows back to real time |
| `src/engine/cues.ts` | Turning words into captions, and keeping times right through edits |
| `src/engine/formats.ts` | Caption files in and out |
| `src/engine/draw.ts` | Painting a caption. The preview and the exported video share it |
| `src/engine/burn.ts` | The captioned copy of the video |
| `src/studio/` | The editor (React) |
| `index.html`, `src/landing/` | The landing page and the hare |

Leaving out the silence matters. Whisper tends to invent sentences when it is given a quiet stretch, and it takes as long over silence as over speech.

## How well it hears

Words it got right on 60 read-aloud clips per language from [FLEURS](https://arxiv.org/abs/2205.12446) (first 60 different sentences of the test split, case and punctuation ignored):

| | Quick (Whisper base) | Careful (Whisper small) |
|---|---|---|
| English | 90% | 94% |
| Filipino | 57% | 77% |

Word error rates, which also count words it added: English 12% and 7%, Filipino 53% and 28%.

## Limits

- It doesn't tell speakers apart.
- Singing, crosstalk and loud music confuse it.
- It takes time. On a four-core test machine, Quick ran about four times faster than real time and Careful about as fast as real time. Phones are slower. Use Quick there, and keep the screen on.
- It takes memory. A one-hour file with Quick used about 2 GB, so close other tabs for long recordings.
- It can't open AVI, WMV, AMR or DRM-locked files, or video with AC3 sound.
- The captioned video needs a browser with WebCodecs, such as a current Chrome, Edge or Safari. The caption files don't.

## Credits

[Whisper](https://github.com/openai/whisper) by OpenAI (MIT), as converted by the [ONNX Community](https://huggingface.co/onnx-community). [Transformers.js](https://github.com/huggingface/transformers.js) (Apache-2.0), [ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT), [Mediabunny](https://mediabunny.dev) (MPL-2.0), [Silero VAD](https://github.com/snakers4/silero-vad) (MIT), and the fonts Dela Gothic One and Atkinson Hyperlegible Next (OFL). The hare's voice in the sample clip is [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache-2.0). The hare is drawn by the code in `scripts/draw-hare.mjs`.

MIT licensed.

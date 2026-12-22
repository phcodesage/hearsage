import type { Cue } from './cues';
import { cueAt } from './cues';
import { CAPTION_FONT, drawCaption } from './draw';
import type { Look } from './look';

export const canBurn = () => typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined';

/** Writes a copy of the video with the captions painted on. Runs on the visitor's device. */
export async function burn(
  file: File,
  cues: Cue[],
  look: Look,
  line: number,
  onProgress: (done: number) => void,
  signal: AbortSignal,
): Promise<{ blob: Blob; ext: 'mp4' | 'webm' }> {
  const mb = await import('mediabunny');
  await document.fonts.load(`800 40px ${CAPTION_FONT}`);
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  const video = await input.getPrimaryVideoTrack();
  if (!video) throw new Error('No video');
  const width = await video.getDisplayWidth();
  const height = await video.getDisplayHeight();
  const mp4 = (await mb.getFirstEncodableVideoCodec(['avc'], { width, height })) !== null;
  const target = new mb.BufferTarget();
  const output = new mb.Output({
    format: mp4 ? new mb.Mp4OutputFormat({ fastStart: 'in-memory' }) : new mb.WebMOutputFormat(),
    target,
  });
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false })!;
  const conversion = await mb.Conversion.init({
    input,
    output,
    tracks: 'primary',
    video: {
      codec: mp4 ? 'avc' : 'vp9',
      quality: mb.QUALITY_HIGH,
      forceTranscode: true,
      process: (sample) => {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, width, height);
        sample.draw(ctx, 0, 0, width, height);
        const i = cueAt(cues, sample.timestamp + 0.001);
        if (i >= 0) drawCaption(ctx, width, height, cues[i], sample.timestamp, look, line);
        return canvas;
      },
      processedWidth: width,
      processedHeight: height,
    },
  });
  if (!conversion.isValid || !conversion.utilizedTracks.some((t) => t.isVideoTrack())) throw new Error('This browser can’t write this video');
  conversion.onProgress = onProgress;
  signal.addEventListener('abort', () => void conversion.cancel(), { once: true });
  await conversion.execute();
  if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
  input.dispose();
  return { blob: new Blob([target.buffer!], { type: mp4 ? 'video/mp4' : 'video/webm' }), ext: mp4 ? 'mp4' : 'webm' };
}

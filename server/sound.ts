/** Longest piece of sound one request may carry. The app sends 28 seconds at most. */
export const MAX_SECONDS = 30.5;
export const MAX_BYTES = 44 + 16000 * 2 * 31;

/**
 * How long a piece of sound is, read from the bytes and not from what the sender says.
 * Knows the two kinds the app sends: Opus in Ogg, and plain 16 kHz WAV. Null means neither.
 */
export function secondsOf(bytes: Uint8Array): number | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number, text: string) => at + text.length <= bytes.length && [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));
  if (tag(0, 'RIFF') && tag(8, 'WAVEfmt ') && tag(36, 'data')) {
    const plain = v.getUint16(20, true) === 1 && v.getUint16(22, true) === 1 && v.getUint32(24, true) === 16000 && v.getUint16(34, true) === 16;
    const size = v.getUint32(40, true);
    return plain && size === bytes.length - 44 ? size / 32000 : null;
  }
  if (!tag(0, 'OggS')) return null;
  let at = 0;
  let serial = -1;
  let packets = 0;
  let start = -1; // where the packet being read begins, or -1 between packets
  let ms = 0;
  while (at < bytes.length) {
    if (!tag(at, 'OggS') || at + 27 > bytes.length) return null;
    const id = v.getUint32(at + 14, true);
    if (serial < 0) serial = id;
    if (id !== serial) return null; // one stream only
    const lanes = bytes[at + 26];
    let read = at + 27 + lanes;
    for (let i = 0; i < lanes; i++) {
      const size = bytes[at + 27 + i];
      if (start < 0) start = read;
      read += size;
      if (size === 255) continue; // goes on in the next lane
      if (read > bytes.length) return null;
      if (packets === 0 && (!tag(start, 'OpusHead') || bytes[start + 9] !== 1)) return null;
      if (packets > 1 && read > start) ms += packetMs(bytes[start], bytes[start + 1]);
      packets++;
      start = -1;
    }
    at = read;
  }
  return at === bytes.length && ms > 0 ? ms / 1000 : null;
}

/** Every Opus packet opens with a byte that says how much sound it holds. Lengths written elsewhere can be made up. */
function packetMs(first: number, second = 0): number {
  const config = first >> 3;
  const frame = config < 12 ? [10, 20, 40, 60][config & 3] : config < 16 ? [10, 20][config & 1] : [2.5, 5, 10, 20][config & 3];
  const kind = first & 3;
  return frame * (kind === 0 ? 1 : kind === 3 ? second & 63 : 2);
}

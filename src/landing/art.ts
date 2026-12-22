import { earsSvg, hareSvg } from './hare.ts';

export const cupSvg = `<svg class="cup" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11h12v5a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM16 12h1.5a2.5 2.5 0 0 1 0 5H16"/><path fill="currentColor" stroke-width="1" d="M10 9C7 7.500 7 4.500 10 2c3 2.500 3 5.500 0 7Z"/></svg>`;

const face = hareSvg.match(/<g class="whiskers">[\s\S]*(?=<\/g><\/svg>)/)![0];
export const faceSvg = `<svg class="face" viewBox="10 48 280 122" aria-hidden="true">${face}</svg>`;

/** Fills the drawing slots in index.html at build time, so the page never flashes without its hare. */
export const slots: Record<string, string> = { hare: hareSvg, ears: earsSvg, face: faceSvg, cup: cupSvg };

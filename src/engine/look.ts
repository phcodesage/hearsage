/** How captions look on the picture. Shared by the preview, the ASS file and the video export. */
export type Look = {
  id: string;
  name: string;
  ink: string;
  /** Box colour, or null for outlined text. */
  box: string | null;
  boxAlpha: number;
  /** Colour of the word being said, or null for none. */
  active: string | null;
  upper: boolean;
  /** Letter size as a share of the picture's shorter side. */
  size: number;
  place: 'top' | 'middle' | 'bottom';
};

export const LOOKS: Look[] = [
  { id: 'broadcast', name: 'Broadcast', ink: '#FFFFFF', box: '#0B110D', boxAlpha: 1, active: null, upper: false, size: 0.055, place: 'bottom' },
  { id: 'cinema', name: 'Cinema', ink: '#FFE45C', box: null, boxAlpha: 0, active: null, upper: false, size: 0.058, place: 'bottom' },
  { id: 'reel', name: 'Reel', ink: '#FFFFFF', box: null, boxAlpha: 0, active: '#FFE45C', upper: true, size: 0.085, place: 'middle' },
  { id: 'leaf', name: 'Leaf', ink: '#13231A', box: '#C9DDBB', boxAlpha: 1, active: '#C2340F', upper: false, size: 0.055, place: 'bottom' },
];

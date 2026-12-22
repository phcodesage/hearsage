import { createRoot } from 'react-dom/client';
import { Studio } from './Studio';
import type { Choice } from './Setup';

/** Opens the studio over the landing page. Returns a function that closes it. */
export function mount(el: HTMLElement, file: File, instant: Partial<Choice> | undefined, onLeave: () => void): () => void {
  const root = createRoot(el);
  let n = 0;
  const show = (f: File, i?: Partial<Choice>) => {
    document.title = `${f.name} · Hearsage`;
    root.render(<Studio key={n++} file={f} instant={i} onLeave={onLeave} onFile={(next) => show(next)} />);
  };
  show(file, instant);
  return () => root.unmount();
}

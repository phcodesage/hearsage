/** The same few actions, used by the editor and by the page a shared link opens. */
import { clock } from './engine/formats';
import { fileName, toText, toWord, type Transcript } from './engine/transcript';

export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

export function saveTranscript(t: Transcript, times: boolean, as: 'txt' | 'docx'): string {
  const name = `${fileName(t.title)}.${as}`;
  // The mark at the start tells older Windows programs that this is UTF-8.
  if (as === 'txt') saveBlob(new Blob(['\ufeff', toText(t, times)], { type: 'text/plain;charset=utf-8' }), name);
  else saveBlob(new Blob([toWord(t, times)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), name);
  return name;
}

/** Fills a box with the paragraphs. Only ever as text, since a shared link can hold anything. */
export function layOut(box: HTMLElement, t: Transcript, times: boolean) {
  box.lang = t.language;
  box.replaceChildren(
    ...t.paragraphs.map((p) => {
      const el = document.createElement('p');
      el.dir = 'auto';
      if (times) {
        const time = document.createElement('time');
        time.textContent = clock(p.at, false);
        el.append(time, ' ');
      }
      el.append(p.text);
      return el;
    }),
  );
}

/** Prints the transcript and nothing else. Every print window can also save a PDF. */
export function printTranscript(t: Transcript, times: boolean) {
  const sheet = document.createElement('div');
  sheet.id = 'print';
  const title = document.createElement('h1');
  title.textContent = t.title;
  const body = document.createElement('div');
  layOut(body, t, times);
  sheet.append(title, body);
  document.body.append(sheet);
  document.body.classList.add('printing');
  const was = document.title;
  document.title = fileName(t.title);
  const done = () => {
    document.title = was;
    document.body.classList.remove('printing');
    sheet.remove();
  };
  addEventListener('afterprint', done, { once: true });
  print();
}

export const canShare = () => typeof navigator.share === 'function';

/** Opens the device's own share sheet. Short ones go as a message, longer ones as a file. False when it couldn't. */
export async function shareTranscript(t: Transcript, times: boolean): Promise<boolean> {
  const text = toText(t, times).trim();
  const file = new File([text], `${fileName(t.title)}.txt`, { type: 'text/plain' });
  const data = text.length > 3000 && navigator.canShare?.({ files: [file] }) ? { files: [file], title: t.title } : { title: t.title, text };
  try {
    await navigator.share(data);
    return true;
  } catch (e) {
    return (e as Error).name === 'AbortError'; // closing the share sheet is not a problem
  }
}

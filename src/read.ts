import './base.css';
import './landing/landing.css';
import './read.css';
import { fromLink, toText, type Transcript } from './engine/transcript';
import { layOut, printTranscript, saveTranscript } from './paper';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const times = $<HTMLInputElement>('times');
let t: Transcript | null = null;

const show = () => t && layOut($('words'), t, times.checked);
async function open() {
  t = await fromLink(location.hash);
  $('reader').hidden = !t;
  $('broken').hidden = !!t;
  if (!t) return;
  $('title').textContent = t.title;
  document.title = `${t.title} · Hearsage`;
  $('note').textContent = '';
  show();
}
times.addEventListener('change', show);
addEventListener('hashchange', () => void open());
$('word').onclick = () => t && ($('note').textContent = `${saveTranscript(t, times.checked, 'docx')} is in your downloads.`);
$('text').onclick = () => t && ($('note').textContent = `${saveTranscript(t, times.checked, 'txt')} is in your downloads.`);
$('print-it').onclick = () => t && printTranscript(t, times.checked);
$('copy').onclick = async () => {
  if (!t) return;
  $('note').textContent = await navigator.clipboard.writeText(toText(t, times.checked).trim()).then(() => 'Text copied.', () => 'This browser wouldn’t copy that. Select the words and copy them yourself.');
};
void open();

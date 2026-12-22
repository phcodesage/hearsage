const o = document.querySelector('#o');
const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}' ]/gu, ' ').split(/\s+/).filter(Boolean);
const score = (a, b) => { const D = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i ? (j ? 0 : [i, 0]) : [j, 0]))); for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) { const m = a[i - 1] === b[j - 1]; D[i][j] = [[D[i - 1][j - 1][0] + (m ? 0 : 1), D[i - 1][j - 1][1] + (m ? 1 : 0)], [D[i - 1][j][0] + 1, D[i - 1][j][1]], [D[i][j - 1][0] + 1, D[i][j - 1][1]]].reduce((x, y) => (y[0] < x[0] || (y[0] === x[0] && y[1] > x[1]) ? y : x)); } return D[a.length][b.length]; };
document.querySelector('#f').onchange = async (e) => {
  const { key, clips } = JSON.parse(await e.target.files[0].text());
  const sum = {}; const log = []; let first;
  const queue = [...clips];
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let c; (c = queue.shift()); ) {
      const body = Uint8Array.from(atob(c.b64), (x) => x.charCodeAt(0));
      let r; for (let i = 0; i < 3; i++) { r = await fetch(`/api/bench?language=${c.ask ?? c.lang}`, { method: 'POST', body, headers: { 'X-Bench': key } }).then((x) => x.json()).catch((err) => ({ error: String(err) })); if (r.out) break; }
      const s = (sum[c.set] ??= { clips: 0, words: 0, right: 0, wrong: 0, seconds: 0, ms: 0, failed: 0, heardAs: {} });
      if (!r.out) { s.failed++; log.push(`${c.set} ${c.id} ${r.error}`); continue; }
      first ??= r;
      const ref = norm(c.ref); const [bad, good] = score(ref, norm(r.out.text));
      s.clips++; s.words += ref.length; s.wrong += bad; s.right += good; s.seconds += r.seconds; s.ms += r.ms;
      const l = r.out.transcription_info?.language; s.heardAs[l] = (s.heardAs[l] ?? 0) + 1;
      if (bad / ref.length > 0.35) log.push(`${c.set} ${c.id} ${bad}/${ref.length}\n  REF ${c.ref}\n  GOT ${r.out.text}`);
      o.textContent = JSON.stringify(sum) + `\nleft ${queue.length}`;
    }
  }));
  o.textContent = `DONE\n${JSON.stringify(sum, null, 1)}\n${log.join('\n')}\nFIRST ${JSON.stringify(first).slice(0, 3000)}`;
};

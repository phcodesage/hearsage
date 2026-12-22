/** Draws the Hearsage hare: a caption block for a head and two sage leaves for ears. Prints src/landing/hare.ts. */
import { writeFileSync } from 'node:fs';
const f = (n) => +n.toFixed(1);

/** One leaf, base at 0,0, pointing up. Sage leaves are long, blunt and finely scalloped. */
function leaf(len, wide, scallops, lean) {
  const half = (t) => wide * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 0.62) * (0.8 + 0.34 * t);
  const mid = (t) => lean * t * t;
  const side = (dir) => {
    const pts = [];
    for (let i = 0; i <= scallops; i++) {
      const t = 0.035 + (i / scallops) * 0.945;
      pts.push([mid(t) + dir * half(t), -len * t]);
    }
    return pts;
  };
  const L = side(-1);
  const R = side(1).reverse();
  const scallop = (pts, dir) => pts.slice(1).map(([x, y], i) => {
    const [px, py] = pts[i];
    const bulge = 5 + wide * 0.05;
    return `Q${f((px + x) / 2 + dir * bulge)} ${f((py + y) / 2)} ${f(x)} ${f(y)}`;
  }).join('');
  const tip = [mid(1), -len * 1.02];
  const edge = `M0 0Q${f(-wide * 0.25)} ${f(-len * 0.01)} ${f(L[0][0])} ${f(L[0][1])}${scallop(L, -1)}Q${f(tip[0])} ${f(tip[1] - 6)} ${f(R[0][0])} ${f(R[0][1])}${scallop(R, 1)}Q${f(wide * 0.25)} ${f(-len * 0.01)} 0 0Z`;
  const rib = `M0 0Q${f(mid(0.5) * 0.6)} ${f(-len * 0.5)} ${f(mid(0.93))} ${f(-len * 0.93)}`;
  let veins = '';
  for (let i = 1; i <= 8; i++) {
    const t = 0.1 + i * 0.09;
    for (const d of [-1, 1]) {
      const reach = half(t + 0.07) * 0.78;
      veins += `M${f(mid(t))} ${f(-len * t)}Q${f(mid(t) + d * reach * 0.6)} ${f(-len * (t + 0.03))} ${f(mid(t + 0.09) + d * reach)} ${f(-len * (t + 0.09))}`;
    }
  }
  return { edge, rib, veins };
}
const a = leaf(300, 60, 13, -26);
const b = leaf(286, 57, 12, 30);
writeFileSync('src/landing/hare.ts', `// Made by scripts/draw-hare.mjs. Edit that, not this.
const ear = (side: 'l' | 'r', e: { edge: string; rib: string; veins: string }) =>
  \`<g class="ear ear-\${side}"><g class="ear-tilt"><path class="leaf" d="\${e.edge}"/><path class="veins" d="\${e.veins}"/><path class="rib" d="\${e.rib}"/></g></g>\`;
const L = ${JSON.stringify(a)};
const R = ${JSON.stringify(b)};

/** Just the ears, for growing out of another box. */
export const earsSvg = \`<svg class="ears" viewBox="0 0 320 330" aria-hidden="true"><g transform="translate(104 326)">\${ear('l', L)}</g><g transform="translate(216 326)">\${ear('r', R)}</g></svg>\`;

const face = \`<rect class="head" x="0" y="0" width="300" height="190" rx="26"/>
<g class="whiskers"><path d="M26 112H78M34 134H70M274 112H222M266 134H230"/></g>
<g class="eyes"><g class="eye"><ellipse cx="104" cy="78" rx="17" ry="21"/><circle class="pupil" cx="104" cy="80" r="8"/></g><g class="eye"><ellipse cx="196" cy="78" rx="17" ry="21"/><circle class="pupil" cx="196" cy="80" r="8"/></g></g>
<path class="nose" d="M138 112h24a4 4 0 0 1 3 6l-10 13a6 6 0 0 1-10 0l-10-13a4 4 0 0 1 3-6Z"/>
<path class="teeth" d="M139 146h22v15a4 4 0 0 1-4 4h-14a4 4 0 0 1-4-4Z"/><path class="gap" d="M150 148v16"/><path class="mouth" d="M150 134v8q-10 12-24 6M150 142q10 12 24 6"/>\`;

export const hareSvg = \`<svg class="hare" viewBox="0 0 340 500" aria-hidden="true"><g transform="translate(112 318)">\${ear('l', L)}</g><g transform="translate(228 318)">\${ear('r', R)}</g><g transform="translate(20 300)">\${face}</g></svg>\`;
`);

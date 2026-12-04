/**
 * Built-in sticker graphics: simple original vector art drawn for this app (free to use in any
 * camo). All are white on transparent so the tint colour fully controls their colour.
 */

const circ = (cx: number, cy: number, r: number) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const svg = (vb: string, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}">${body}</svg>`;
const fill = (d: string, evenodd = false) => `<path fill="#fff"${evenodd ? ' fill-rule="evenodd"' : ''} d="${d}"/>`;

function sun(): string {
  let d = circ(50, 50, 20);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2, b = 0.13;
    const p = (r: number, t: number) => `${(50 + Math.cos(t) * r).toFixed(1)} ${(50 + Math.sin(t) * r).toFixed(1)}`;
    d += `M${p(26, a - b)}L${p(47, a)}L${p(26, a + b)}z`;
  }
  return svg('0 0 100 100', fill(d));
}

function snowflake(): string {
  let d = '';
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const p = (r: number, t: number) => `${(50 + Math.cos(t) * r).toFixed(1)} ${(50 + Math.sin(t) * r).toFixed(1)}`;
    d += `M50 50L${p(44, a)}M${p(26, a)}L${p(36, a + 0.32)}M${p(26, a)}L${p(36, a - 0.32)}`;
  }
  return svg('0 0 100 100', `<path fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" d="${d}"/>`);
}

function radiation(): string {
  let d = circ(50, 50, 8);
  for (let i = 0; i < 3; i++) {
    const a0 = ((i * 120 - 90 - 30) * Math.PI) / 180, a1 = ((i * 120 - 90 + 30) * Math.PI) / 180;
    const p = (r: number, t: number) => `${(50 + Math.cos(t) * r).toFixed(2)} ${(50 + Math.sin(t) * r).toFixed(2)}`;
    d += `M${p(14, a0)}L${p(46, a0)}A46 46 0 0 1 ${p(46, a1)}L${p(14, a1)}A14 14 0 0 0 ${p(14, a0)}z`;
  }
  return svg('0 0 100 100', fill(d));
}

function barcode(): string {
  const widths = [3, 1, 2, 1, 4, 1, 1, 3, 2, 1, 1, 2, 3, 1, 2, 4, 1, 1, 2, 1, 3, 2, 1, 2, 1, 3, 1];
  let x = 4, d = '';
  widths.forEach((w, i) => {
    if (i % 2 === 0) d += `M${x} 6h${w * 2.2}v52h${-w * 2.2}z`;
    x += w * 2.2;
  });
  return svg(`0 0 ${Math.ceil(x + 4)} 64`, fill(d));
}

function splat(): string {
  const n = 18;
  let d = '';
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = 26 + (i % 3 === 0 ? 16 : i % 2 ? 6 : 10);
    const x = 50 + Math.cos(a) * r, y = 50 + Math.sin(a) * r;
    d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  d += 'z' + circ(88, 20, 5) + circ(12, 84, 4) + circ(90, 80, 3) + circ(16, 14, 3);
  return svg('0 0 100 100', `<path fill="#fff" stroke="#fff" stroke-width="6" stroke-linejoin="round" d="${d}"/>`);
}

function pixelHeart(): string {
  const rows = ['.XX...XX.', 'XXXX.XXXX', 'XXXXXXXXX', 'XXXXXXXXX', '.XXXXXXX.', '..XXXXX..', '...XXX...', '....X....'];
  let d = '';
  rows.forEach((r, y) => [...r].forEach((c, x) => { if (c === 'X') d += `M${x * 10} ${y * 10}h10v10h-10z`; }));
  return svg('0 0 90 80', fill(d));
}

function dice(): string {
  return svg('0 0 100 100', fill('M18 6h64a12 12 0 0 1 12 12v64a12 12 0 0 1-12 12H18A12 12 0 0 1 6 82V18A12 12 0 0 1 18 6z' + circ(28, 28, 8) + circ(72, 28, 8) + circ(50, 50, 8) + circ(28, 72, 8) + circ(72, 72, 8), true));
}

/** Hazard stripes etc. from the original decal set plus the new stickers. */
export const GRAPHICS: { name: string; tags: string; svg: string }[] = [
  { name: 'Skull', tags: 'death danger skeleton', svg: svg('0 0 100 110', fill('M50 4C26 4 10 20 10 44c0 14 6 24 14 30v16c0 4 3 7 7 7h6v-10h7v10h12v-10h7v10h6c4 0 7-3 7-7V74c8-6 14-16 14-30C90 20 74 4 50 4z' + circ(34, 48, 10) + circ(66, 48, 10) + 'M50 60l-7 13h14z', true)) },
  { name: 'Flame', tags: 'fire hot burn', svg: svg('0 0 100 100', fill('M52 2c4 20 24 28 24 52 0 22-12 40-26 40S24 80 24 58c0-12 8-20 10-30 6 8 4 18 10 22 4-14-6-32 8-48z')) },
  { name: 'Lightning bolt', tags: 'electric thunder power', svg: svg('0 0 100 100', fill('M60 2 16 58h28l-8 40 48-62H56z')) },
  { name: 'Crown', tags: 'king royal gold', svg: svg('0 0 100 100', fill('M6 28 28 54 50 16 72 54 94 28 84 80H16zM16 86h68v8H16z')) },
  { name: 'Heart', tags: 'love', svg: svg('0 0 100 100', fill('M50 90 12 52C0 40 4 14 26 12c12-1 20 6 24 14 4-8 12-15 24-14 22 2 26 28 14 40z')) },
  { name: 'Gem', tags: 'diamond jewel', svg: svg('0 0 100 100', fill('M22 10h56l20 26-48 58L2 36z')) },
  { name: 'Shield', tags: 'badge crest defence', svg: svg('0 0 100 100', fill('M50 4 90 16v30c0 26-18 42-40 50C28 88 10 72 10 46V16z')) },
  { name: 'Spade', tags: 'card ace poker', svg: svg('0 0 100 100', fill('M50 4C38 22 8 38 8 60c0 14 12 22 24 20 6-1 10-4 13-8-1 10-5 18-13 22h36c-8-4-12-12-13-22 3 4 7 7 13 8 12 2 24-6 24-20C92 38 62 22 50 4z')) },
  { name: 'Bullseye', tags: 'target rings', svg: svg('0 0 100 100', fill(circ(50, 50, 46) + circ(50, 50, 34) + circ(50, 50, 22) + circ(50, 50, 10), true)) },
  { name: 'Anchor', tags: 'navy sea', svg: svg('0 0 100 100', '<g fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round"><circle cx="50" cy="14" r="8"/><path d="M50 22v70M30 38h40M14 58c4 20 18 34 36 34s32-14 36-34"/></g>' + fill('M4 64 14 50 24 64zM76 64 86 50 96 64z')) },
  { name: 'Paw print', tags: 'animal dog cat', svg: svg('0 0 100 100', '<g fill="#fff"><ellipse cx="50" cy="68" rx="22" ry="18"/><ellipse cx="22" cy="42" rx="9" ry="12"/><ellipse cx="40" cy="22" rx="9" ry="13"/><ellipse cx="60" cy="22" rx="9" ry="13"/><ellipse cx="78" cy="42" rx="9" ry="12"/></g>') },
  { name: 'Sun', tags: 'rays summer', svg: sun() },
  { name: 'Crescent moon', tags: 'night', svg: svg('0 0 100 100', fill('M60 6a44 44 0 1 0 34 72A36 36 0 1 1 60 6z')) },
  { name: 'Snowflake', tags: 'ice winter frost', svg: snowflake() },
  { name: 'Radiation', tags: 'nuclear hazard toxic', svg: radiation() },
  { name: 'Rank chevrons', tags: 'military sergeant stripes', svg: svg('0 0 100 112', fill('M10 6 50 28 90 6v14L50 42 10 20zM10 36 50 58 90 36v14L50 72 10 50zM10 66 50 88 90 66v14l-40 22-40-22z')) },
  { name: 'Barcode', tags: 'code tech', svg: barcode() },
  { name: 'Hexagon badge', tags: 'hex frame', svg: svg('0 0 100 100', fill('M50 4 90 27v46L50 96 10 73V27zM50 18 22 34v32l28 16 28-16V34z', true)) },
  { name: 'Pixel heart', tags: 'retro 8-bit game', svg: pixelHeart() },
  { name: 'Splat', tags: 'paint splash ink', svg: splat() },
  { name: 'Dice', tags: 'luck game', svg: dice() },
  { name: 'Eye', tags: 'watch vision', svg: svg('0 0 100 100', fill('M4 50C20 20 80 20 96 50 80 80 20 80 4 50z' + circ(50, 50, 18) + circ(50, 50, 8), true)) },
  { name: 'Plus', tags: 'cross medic', svg: svg('0 0 100 100', fill('M38 6h24v32h32v24H62v32H38V62H6V38h32z')) },
  { name: 'Ribbon banner', tags: 'banner label', svg: svg('0 0 100 80', fill('M4 30h20v-10h52v10h20L86 46l10 16H76v10H24V62H4l10-16z')) },
  { name: 'Claw marks', tags: 'scratch beast', svg: svg('0 0 100 100', '<path fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" d="M20 8c12 30 12 60 0 86M46 4c12 32 12 66 0 92M72 8c12 30 12 60 0 86"/>') },
  // original decal set
  { name: 'Chevron', tags: 'arrow v', svg: svg('0 0 100 100', fill('M10 20 50 55 90 20v25L50 80 10 45z')) },
  { name: 'Star', tags: 'military', svg: svg('0 0 100 100', fill('m50 5 13 30 32 3-24 21 7 32-28-17-28 17 7-32L5 38l32-3z')) },
  { name: 'Hazard stripes', tags: 'warning caution', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60"><defs><clipPath id="c"><rect width="200" height="60" rx="4"/></clipPath></defs><g clip-path="url(#c)"><rect width="200" height="60" fill="#111"/><g fill="#ffb000">' + Array.from({ length: 9 }, (_, i) => `<path d="M${i * 30 - 30} 60 L${i * 30} 0 H${i * 30 + 15} L${i * 30 - 15} 60z"/>`).join('') + '</g></g></svg>' },
  { name: 'Crosshair', tags: 'scope sniper aim', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" stroke="#fff" stroke-width="6"><circle cx="50" cy="50" r="32"/><path d="M50 4v30M50 66v30M4 50h30M66 50h30"/></svg>' },
  { name: 'Arrow', tags: 'direction', svg: svg('0 0 100 60', fill('M0 20h60V0l40 30-40 30V40H0z')) },
  { name: 'Roundel', tags: 'air force circle', svg: svg('0 0 100 100', fill(circ(50, 50, 46) + circ(50, 50, 30) + circ(50, 50, 14), true)) },
  { name: 'Warning triangle', tags: 'caution danger', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 90"><path d="M50 4 96 86H4z" fill="#ffb000" stroke="#111" stroke-width="5" stroke-linejoin="round"/><path d="M47 30h6l-1 30h-4zM50 66a4 4 0 1 1 0 8 4 4 0 0 1 0-8z" fill="#111"/></svg>' },
  { name: 'Tally marks', tags: 'kills count', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 70" stroke="#fff" stroke-width="7" stroke-linecap="round"><path d="M15 8v54M32 8v54M49 8v54M66 8v54M8 54 76 16"/></svg>' },
  { name: 'Number 01', tags: 'number digits', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"><text x="60" y="66" font-family="Bahnschrift, Arial Black, sans-serif" font-weight="800" font-size="72" text-anchor="middle" fill="#fff">01</text></svg>' },
  { name: 'Wings', tags: 'pilot air', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 60"><path d="M80 20c-20-14-50-18-78-12 14 4 22 8 30 14-10 0-18 2-26 6 16 0 30 2 40 8-6 2-12 4-16 8 20-2 36 0 50 6 14-6 30-8 50-6-4-4-10-6-16-8 10-6 24-8 40-8-8-4-16-6-26-6 8-6 16-10 30-14-28-6-58-2-78 12z" fill="#fff"/><circle cx="80" cy="30" r="9" fill="#fff"/></svg>' },
];

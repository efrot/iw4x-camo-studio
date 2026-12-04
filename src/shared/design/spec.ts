/**
 * Design specs: the editable recipe behind a design (pattern + optional overlay pattern + surface
 * finishes). Applying a design turns it into ordinary layers (a group the user can open in the
 * Advanced Studio); the recipe is kept on the group so the design can still be recoloured,
 * remixed or re-rolled later.
 */
import type { BlendMode, ChannelId } from '../document/model';
import type { PixelBuffer } from '../document/composite';
import { STYLE_MAP } from '../generate/styles';
import { cover, fbm, hash01, perlin, turbulence, worley } from '../generate/noise';
import { fitPalette, hexToRgb, isHexColor, luminance } from './color';

export interface PatternSpec {
  style: string;
  seed: number;
  params: Record<string, number>;
  palette: string[];
  /** pattern units across a camo tile (weapon textures use twice as many) */
  scale: number;
}

export type FinishId =
  | 'worn' | 'scratched' | 'distressed' | 'dirt' | 'rust' | 'grunge' | 'cracked' | 'burnt' | 'grain'
  | 'splatter' | 'weathered' | 'brushed' | 'carbon' | 'emboss' | 'matte' | 'glossy';

export interface FinishSpec {
  id: FinishId;
  /** 0..1 */
  amount: number;
  seed: number;
}

export interface DesignSpec {
  version: 1;
  name: string;
  presetId?: string;
  base: PatternSpec;
  /** a second pattern mixed over the base (design mixer) */
  overlay?: PatternSpec & { amount: number; blend: BlendMode; mask: number };
  finishes: FinishSpec[];
}

/**
 * How a finish reaches the game. `baked`: painted into the colour texture (always visible in
 * game). `specular`: changes the specular map, which only weapon textures have. MW2's camo slots
 * only change colour, so specular finishes do nothing for camo patterns.
 */
export type FinishSupport = 'baked' | 'specular';

export interface FinishDef {
  id: FinishId;
  label: string;
  description: string;
  support: FinishSupport;
  blend: BlendMode;
  channel: ChannelId;
  defaultAmount: number;
  /** words people might search for */
  aliases: string[];
}

export const FINISHES: FinishDef[] = [
  { id: 'worn', label: 'Worn paint', description: 'Paint chipped away to bare metal in patches.', support: 'baked', blend: 'normal', channel: 'color', defaultAmount: 0.4, aliases: ['wear', 'chipped', 'used', 'battle worn'] },
  { id: 'scratched', label: 'Scratched metal', description: 'Thin bright scratches.', support: 'baked', blend: 'screen', channel: 'color', defaultAmount: 0.5, aliases: ['scratches', 'scuffs'] },
  { id: 'distressed', label: 'Distressed', description: 'Rough, flaked spots like an old finish.', support: 'baked', blend: 'multiply', channel: 'color', defaultAmount: 0.45, aliases: ['distressed edges', 'aged', 'flaking'] },
  { id: 'dirt', label: 'Dirt', description: 'Soft brown grime collected in patches.', support: 'baked', blend: 'multiply', channel: 'color', defaultAmount: 0.4, aliases: ['mud', 'grime', 'dusty'] },
  { id: 'rust', label: 'Rust', description: 'Orange-brown corrosion spots.', support: 'baked', blend: 'normal', channel: 'color', defaultAmount: 0.35, aliases: ['corrosion', 'oxidised'] },
  { id: 'grunge', label: 'Grunge', description: 'Dark speckles and stains.', support: 'baked', blend: 'multiply', channel: 'color', defaultAmount: 0.45, aliases: ['dirty', 'gritty'] },
  { id: 'cracked', label: 'Cracked paint', description: 'A network of fine cracks.', support: 'baked', blend: 'multiply', channel: 'color', defaultAmount: 0.45, aliases: ['cracks', 'crackle'] },
  { id: 'burnt', label: 'Heat tint', description: 'Blue, purple and gold heat colouring like burnt titanium.', support: 'baked', blend: 'overlay', channel: 'color', defaultAmount: 0.5, aliases: ['burnt', 'titanium', 'anodised', 'heat'] },
  { id: 'grain', label: 'Grain', description: 'Fine film grain for a less digital look.', support: 'baked', blend: 'overlay', channel: 'color', defaultAmount: 0.35, aliases: ['noise', 'film'] },
  { id: 'splatter', label: 'Ink splatter', description: 'Dark ink splashes and droplets.', support: 'baked', blend: 'normal', channel: 'color', defaultAmount: 0.35, aliases: ['paint splash', 'splash'] },
  { id: 'weathered', label: 'Weathered', description: 'Faded, slightly dusty colours.', support: 'baked', blend: 'screen', channel: 'color', defaultAmount: 0.4, aliases: ['faded', 'sun bleached', 'old'] },
  { id: 'brushed', label: 'Brushed metal', description: 'Fine directional brushing over the design.', support: 'baked', blend: 'overlay', channel: 'color', defaultAmount: 0.45, aliases: ['metal', 'steel', 'satin'] },
  { id: 'carbon', label: 'Carbon weave', description: 'A woven carbon-fibre texture over the design.', support: 'baked', blend: 'overlay', channel: 'color', defaultAmount: 0.4, aliases: ['carbon fiber', 'weave'] },
  { id: 'emboss', label: 'Embossed', description: 'Raised edges along the pattern shapes.', support: 'baked', blend: 'overlay', channel: 'color', defaultAmount: 0.5, aliases: ['relief', 'raised', '3d'] },
  { id: 'matte', label: 'Matte', description: 'Less shine. Changes the shine (specular) map of weapon textures.', support: 'specular', blend: 'multiply', channel: 'specular', defaultAmount: 0.6, aliases: ['dull', 'flat', 'no shine'] },
  { id: 'glossy', label: 'Glossy', description: 'More shine. Changes the shine (specular) map of weapon textures.', support: 'specular', blend: 'screen', channel: 'specular', defaultAmount: 0.5, aliases: ['shiny', 'shine', 'polished', 'make shiny', 'chrome'] },
];

export const FINISH_MAP = new Map(FINISHES.map((f) => [f.id, f]));

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Renders a finish layer. `tile` keeps it seamless (camo tiles); `units` is how many noise periods
 * span the image. `height` (optional, 0..1 per pixel) is the pattern's lightness, used by emboss.
 */
export function renderFinish(f: FinishSpec, W: number, H: number, opts: { units?: number; height?: Float32Array | null } = {}): PixelBuffer {
  const out = new Uint8ClampedArray(W * H * 4);
  const a = clamp01(f.amount);
  const s = f.seed >>> 0;
  const U = Math.max(1, Math.round(opts.units ?? 4));
  const px = U, py = Math.max(1, Math.round((U * H) / W));
  const put = (i: number, rgb: [number, number, number], alpha: number) => {
    const al = clamp01(alpha);
    if (al <= 0) return;
    out[i * 4] = rgb[0]; out[i * 4 + 1] = rgb[1]; out[i * 4 + 2] = rgb[2]; out[i * 4 + 3] = al * 255 + 0.5;
  };
  for (let yy = 0; yy < H; yy++) {
    for (let xx = 0; xx < W; xx++) {
      const i = yy * W + xx;
      const x = ((xx + 0.5) / W) * px, y = ((yy + 0.5) / H) * py;
      switch (f.id) {
        case 'worn': {
          const n = fbm(x * 2, y * 2, px * 2, py * 2, s, 5, 0.55) + turbulence(x * 8, y * 8, px * 8, py * 8, s + 3, 3) * 0.25;
          const t = 0.55 - a * 0.6;
          const c = cover(n, t, 0.02);
          const rim = cover(n, t - 0.035, 0.01) - c;
          if (c > 0) put(i, [108, 112, 118], c);
          else if (rim > 0) put(i, [200, 204, 210], rim * 0.7);
          break;
        }
        case 'scratched': {
          const l1 = Math.abs(perlin(x * 1.5, y * 30, px * 1.5, py * 30, s + 1));
          const l2 = Math.abs(perlin(x * 30, y * 1.5, px * 30, py * 1.5, s + 2));
          const region = cover(fbm(x, y, px, py, s + 3, 3), 0.2 - a * 0.6, 0.1);
          put(i, [235, 238, 240], Math.max(cover(0.02 - l1, 0, 0.008), cover(0.015 - l2, 0, 0.006) * 0.7) * region * (0.4 + a * 0.6));
          break;
        }
        case 'distressed': {
          const n = turbulence(x * 3, y * 3, px * 3, py * 3, s + 4, 5);
          put(i, [70, 64, 58], cover(n, 0.5 - a * 0.35, 0.05) * 0.9);
          break;
        }
        case 'dirt': {
          const n = fbm(x, y, px, py, s + 5, 5, 0.6);
          const d = cover(n, 0.25 - a * 0.6, 0.35);
          put(i, [120, 96, 70], d * (0.35 + a * 0.5));
          break;
        }
        case 'rust': {
          const n = fbm(x * 2, y * 2, px * 2, py * 2, s + 6, 5, 0.6);
          const t = 0.45 - a * 0.55;
          const c = cover(n, t, 0.05);
          if (c > 0) {
            const tone = hash01(xx, yy, s) * 0.25 + clamp01((n - t) * 3) * 0.4;
            put(i, [140 - tone * 60, 66 - tone * 25, 28], c * 0.92);
          }
          break;
        }
        case 'grunge': {
          const st = cover(turbulence(x * 2, y * 2, px * 2, py * 2, s + 7, 5), 0.6 - a * 0.35, 0.12) * 0.6;
          const sp = hash01(xx, yy, s + 8) < a * 0.05 ? 0.8 : 0;
          put(i, [40, 36, 32], Math.max(st, sp));
          break;
        }
        case 'cracked': {
          const n = Math.max(2, Math.round(U * 2.5));
          const w = worley(x * n / U * 2, y * n / U * 2, px * (n / U) * 2, py * (n / U) * 2, s + 9, 0.9);
          const e = w.f2 - w.f1;
          put(i, [30, 28, 26], cover(-e, -(0.02 + a * 0.05), 0.015) * (0.5 + a * 0.5));
          break;
        }
        case 'burnt': {
          const n = fbm(x, y, px, py, s + 10, 4);
          const ph = (n + 1) * 1.5;
          const cols: [number, number, number][] = [[214, 160, 60], [130, 70, 160], [50, 110, 200], [214, 160, 60]];
          const k = Math.floor(ph) % 3, t = ph - Math.floor(ph);
          const c0 = cols[k], c1 = cols[k + 1];
          put(i, [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t], a);
          break;
        }
        case 'grain': {
          const v = hash01(xx, yy, s + 11);
          put(i, v > 0.5 ? [255, 255, 255] : [0, 0, 0], Math.abs(v - 0.5) * 2 * a * 0.6);
          break;
        }
        case 'splatter': {
          const n = Math.max(1, Math.round(U * 0.75));
          const w = worley(x * n / U * 3, y * n / U * 3, px * (n / U) * 3, py * (n / U) * 3, s + 12, 0.8);
          const h = (w.id % 1000) / 1000;
          const edge = fbm(x * 8, y * 8, px * 8, py * 8, s + 13, 3) * 0.12;
          const blob = h < a * 0.6 ? cover(0.1 + 0.2 * h + edge - w.f1, 0, 0.01) : 0;
          const w2 = worley(x * 12, y * 12, px * 12, py * 12, s + 14, 1);
          const drop = hash01(w2.id, 1, s) < a * 0.25 ? cover(0.1 - w2.f1, 0, 0.02) : 0;
          put(i, [18, 18, 20], Math.max(blob, drop));
          break;
        }
        case 'weathered': {
          const n = fbm(x, y, px, py, s + 15, 4);
          put(i, [196, 188, 172], (0.25 + 0.2 * (n + 1) * 0.5) * a);
          break;
        }
        case 'brushed': {
          const n = perlin(x * 2, y * 80, px * 2, py * 80, s + 16) * 0.6 + perlin(x * 4, y * 160, px * 4, py * 160, s + 17) * 0.4;
          const v = clamp01(0.5 + n * 0.9);
          put(i, [v * 255, v * 255, v * 255], a);
          break;
        }
        case 'carbon': {
          const n = U * 8;
          const gx = x * n / U * 2, gy = y * n / U * 2;
          const cx = Math.floor(gx), cy = Math.floor(gy);
          const hz = (((cx + cy) >> 1) & 1) === 0;
          const u = hz ? gy - cy : gx - cx;
          const strand = Math.sin(Math.PI * u);
          const v = clamp01(0.25 + strand * 0.6);
          put(i, [v * 255, v * 255, v * 255], a);
          break;
        }
        case 'emboss': {
          const h = opts.height;
          if (!h) break;
          const xl = (xx - 1 + W) % W, yu = (yy - 1 + H) % H;
          const d = (h[i] - h[yy * W + xl]) + (h[i] - h[yu * W + xx]);
          const v = clamp01(0.5 + d * 2.5);
          put(i, [v * 255, v * 255, v * 255], a);
          break;
        }
        case 'matte':
        case 'glossy': {
          const v = f.id === 'matte' ? 1 - a * 0.85 : 1;
          const g = f.id === 'matte' ? v : a;
          put(i, f.id === 'matte' ? [v * 255, v * 255, v * 255] : [255, 255, 255], f.id === 'matte' ? 1 : g * 0.8);
          break;
        }
      }
    }
  }
  return { width: W, height: H, data: out };
}

// ---------------------------------------------------------------- palettes ↔ styles

/**
 * Puts the given colours into a style's palette slots by lightness rank, so a light colour lands
 * in the slot the style designed for a light colour (keeps patterns readable after recolouring).
 */
export function mapPaletteToStyle(style: string, colors: string[]): string[] {
  const def = STYLE_MAP.get(style)?.palette ?? colors;
  const n = def.length;
  const fitted = fitPalette(colors.filter(isHexColor), n);
  const slotOrder = def.map((c, i) => ({ i, l: luminance(c) })).sort((a, b) => a.l - b.l).map((x) => x.i);
  const colorOrder = [...fitted].sort((a, b) => luminance(a) - luminance(b));
  const out = new Array<string>(n);
  slotOrder.forEach((slot, rank) => (out[slot] = colorOrder[rank]));
  return out;
}

/** Validates a design spec read from a project or settings (never trusts its contents). */
export function sanitizeDesign(raw: unknown): DesignSpec | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const pat = (p: unknown): PatternSpec | null => {
    if (!p || typeof p !== 'object') return null;
    const q = p as Record<string, unknown>;
    if (typeof q.style !== 'string' || !STYLE_MAP.has(q.style)) return null;
    const params: Record<string, number> = {};
    if (q.params && typeof q.params === 'object')
      for (const [k, v] of Object.entries(q.params as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v) && /^\w{1,32}$/.test(k)) params[k] = v;
    const palette = Array.isArray(q.palette) ? q.palette.filter(isHexColor).slice(0, 8) : [];
    return {
      style: q.style,
      seed: typeof q.seed === 'number' && Number.isFinite(q.seed) ? Math.abs(Math.floor(q.seed)) % 2147483647 : 1,
      params,
      palette: palette.length ? palette : STYLE_MAP.get(q.style)!.palette,
      scale: typeof q.scale === 'number' && Number.isFinite(q.scale) ? Math.max(1, Math.min(64, q.scale)) : 3,
    };
  };
  const base = pat(r.base);
  if (!base) return null;
  const ov = r.overlay && typeof r.overlay === 'object' ? (r.overlay as Record<string, unknown>) : null;
  const overlayPat = ov ? pat(ov) : null;
  const BLENDS = ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'color', 'darken', 'lighten', 'hard-light', 'difference'];
  const finishes: FinishSpec[] = Array.isArray(r.finishes)
    ? r.finishes.flatMap((f) => {
        if (!f || typeof f !== 'object') return [];
        const q = f as Record<string, unknown>;
        if (typeof q.id !== 'string' || !FINISH_MAP.has(q.id as FinishId)) return [];
        return [{ id: q.id as FinishId, amount: typeof q.amount === 'number' ? clamp01(q.amount) : 0.5, seed: typeof q.seed === 'number' ? Math.abs(Math.floor(q.seed)) % 2147483647 : 1 }];
      }).slice(0, 8)
    : [];
  return {
    version: 1,
    name: typeof r.name === 'string' ? r.name.slice(0, 80) : 'Design',
    presetId: typeof r.presetId === 'string' ? r.presetId.slice(0, 80) : undefined,
    base,
    overlay: overlayPat && ov
      ? { ...overlayPat, amount: typeof ov.amount === 'number' ? clamp01(ov.amount) : 0.5, blend: (BLENDS.includes(ov.blend as string) ? ov.blend : 'normal') as BlendMode, mask: typeof ov.mask === 'number' ? clamp01(ov.mask) : 0 }
      : undefined,
    finishes,
  };
}

/** The colour every pixel of a solid-colour pattern layer has (for recolouring). */
export function hexRgb(c: string): [number, number, number] {
  return hexToRgb(c);
}

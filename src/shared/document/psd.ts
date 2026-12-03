/**
 * PSD / PSB import and export (ag-psd with useImageData, so no canvas premultiplication
 * ever touches the pixels).
 *
 * Import keeps the layer tree: groups (incl. pass-through), blend modes, opacity, visibility,
 * raster masks, clipping masks, adjustment layers (supported kinds become live adjustments),
 * text layers (rasterised + original text data kept for round trips), layer effects (stroke,
 * drop shadow, outer glow, colour overlay rendered; others preserved), smart objects and vector
 * shapes (rasterised). Everything else is listed in the compatibility report.
 *
 * Channel groups: top-level groups named "@mask", "@specular" or "@gloss" are imported into the
 * matching document channel stack, and export writes those stacks back as hidden groups, so a
 * weapon skin round-trips through Photoshop with its camo mask intact.
 */
import { initializeCanvas, readPsd, writePsdUint8Array } from 'ag-psd';
import type { Psd, Layer as PsdLayer, BlendMode as PsdBlend, LayerEffectsInfo, AdjustmentLayer as PsdAdjustment, Color as PsdColor, PixelData } from 'ag-psd';
import type { Adjustment, BlendMode, ChannelId, DocumentData, DocumentKind, Layer, LayerEffects, LayerMask, PixelLayer } from './model';
import { baseLayer, newId, parseColor, toHex } from './model';
import type { PixelBuffer, PixelSource } from './composite';
import { compositeStack, rasterizePixelLayer, PixelStore, fillValue } from './composite';

export const PSD_MAX_SIZE = 8192;

let canvasReady = false;
/** ag-psd needs factories even with useImageData; plain objects avoid canvas premultiplication everywhere. */
function ensureCanvas(): void {
  if (canvasReady) return;
  canvasReady = true;
  type CanvasFactory = Parameters<typeof initializeCanvas>[0];
  type DataFactory = NonNullable<Parameters<typeof initializeCanvas>[1]>;
  const make = ((w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4), colorSpace: 'srgb' })) as unknown as DataFactory;
  const canvas = ((w: number, h: number) => {
    const OC = (globalThis as { OffscreenCanvas?: new (w: number, h: number) => unknown }).OffscreenCanvas;
    if (OC) return new OC(w, h);
    throw new Error('Canvas is not available in this environment');
  }) as unknown as CanvasFactory;
  initializeCanvas(canvas, make);
}

export interface PsdIssue {
  layer: string;
  feature: string;
  status: 'supported' | 'approximated' | 'rasterised' | 'preserved' | 'unsupported';
  detail: string;
}

export interface PsdReport {
  fileName: string;
  width: number;
  height: number;
  bitsPerChannel: number;
  colorMode: string;
  psb: boolean;
  layerCount: number;
  groupCount: number;
  issues: PsdIssue[];
  /** comparison of our render with the composite Photoshop stored in the file */
  fidelity: { compared: boolean; matchingPixels: number; meanError: number; note: string };
}

export interface PsdImportResult {
  doc: DocumentData;
  buffers: Map<string, PixelBuffer>;
  report: PsdReport;
  composite: PixelBuffer | null;
}

const COLOR_MODES: Record<number, string> = { 0: 'Bitmap', 1: 'Grayscale', 2: 'Indexed', 3: 'RGB', 4: 'CMYK', 7: 'Multichannel', 8: 'Duotone', 9: 'Lab' };

const FROM_PSD: Partial<Record<PsdBlend, BlendMode>> = {
  'pass through': 'pass-through', normal: 'normal', darken: 'darken', multiply: 'multiply', 'color burn': 'color-burn',
  'linear burn': 'linear-burn', 'darker color': 'darker-color', lighten: 'lighten', screen: 'screen', 'color dodge': 'color-dodge',
  'linear dodge': 'add', 'lighter color': 'lighter-color', overlay: 'overlay', 'soft light': 'soft-light', 'hard light': 'hard-light',
  'vivid light': 'vivid-light', 'linear light': 'linear-light', 'pin light': 'pin-light', 'hard mix': 'hard-mix', difference: 'difference',
  exclusion: 'exclusion', subtract: 'subtract', divide: 'divide', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity',
};
const TO_PSD: Record<BlendMode, PsdBlend> = Object.fromEntries(Object.entries(FROM_PSD).map(([k, v]) => [v, k])) as Record<BlendMode, PsdBlend>;

const CHANNEL_GROUPS: Record<string, ChannelId> = { '@mask': 'mask', '@specular': 'specular', '@gloss': 'gloss' };
const CHANNEL_GROUP_NAMES: Record<ChannelId, string> = { color: '', mask: '@mask', specular: '@specular', gloss: '@gloss' };

/** Reads width/height/version from the PSD header without decoding anything. */
export function psdHeader(bytes: Uint8Array): { version: number; width: number; height: number; channels: number; depth: number; mode: number } {
  if (bytes.length < 26 || bytes[0] !== 0x38 || bytes[1] !== 0x42 || bytes[2] !== 0x50 || bytes[3] !== 0x53) throw new Error('Not a PSD/PSB file');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { version: dv.getUint16(4), channels: dv.getUint16(12), height: dv.getUint32(14), width: dv.getUint32(18), depth: dv.getUint16(22), mode: dv.getUint16(24) };
}

function to8bit(p: PixelData): Uint8ClampedArray {
  const d = p.data;
  if (d instanceof Uint8ClampedArray) return d;
  const out = new Uint8ClampedArray(p.width * p.height * 4);
  if (d instanceof Uint8Array) out.set(d);
  else if (d instanceof Uint16Array) for (let i = 0; i < out.length; i++) out[i] = d[i] >> 8;
  else if (d instanceof Float32Array) {
    // 32-bit PSD data is linear; convert to sRGB for colour channels
    for (let i = 0; i < out.length; i++) {
      const v = Math.max(0, Math.min(1, d[i]));
      out[i] = (i & 3) === 3 ? v * 255 : (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255;
    }
  }
  return out;
}

function colorOf(c: PsdColor | undefined, def = '#000000'): string {
  if (!c) return def;
  const x = c as unknown as Record<string, number>;
  if ('r' in x) return toHex(x.r, x.g, x.b);
  if ('fr' in x) return toHex(x.fr * 255, x.fg * 255, x.fb * 255);
  if ('k' in x && !('c' in x)) return toHex(255 - x.k * 2.55, 255 - x.k * 2.55, 255 - x.k * 2.55);
  if ('c' in x) return toHex(255 * (1 - x.c / 100) * (1 - x.k / 100), 255 * (1 - x.m / 100) * (1 - x.k / 100), 255 * (1 - x.y / 100) * (1 - x.k / 100));
  return def;
}

function psdColor(hex: string): PsdColor {
  const [r, g, b] = parseColor(hex);
  return { r, g, b };
}

const px = (u: { value: number } | undefined, def: number) => (u && Number.isFinite(u.value) ? u.value : def);

function importAdjustment(a: PsdAdjustment): { adj: Adjustment | null; approx?: string } {
  switch (a.type) {
    case 'brightness/contrast':
      return { adj: { kind: 'brightnessContrast', brightness: a.brightness ?? 0, contrast: (a as { contrast?: number }).contrast ?? 0 } };
    case 'levels': {
      const c = a.channels?.[0];
      if (!c) return { adj: null };
      const perChannel = (a.channels ?? []).slice(1).some((ch) => ch && (ch.shadowInput !== 0 || ch.highlightInput !== 255 || ch.midtoneInput !== 1));
      return { adj: { kind: 'levels', inBlack: c.shadowInput, inWhite: c.highlightInput, gamma: c.midtoneInput || 1, outBlack: c.shadowOutput, outWhite: c.highlightOutput }, approx: perChannel ? 'per-channel levels ignored (composite RGB used)' : undefined };
    }
    case 'curves': {
      const c = a.channels?.[0];
      if (!c?.length) return { adj: null };
      const perChannel = (a.channels ?? []).slice(1).some((ch) => ch && ch.length > 0);
      return { adj: { kind: 'curves', points: c.map((p) => [p.input, p.output] as [number, number]) }, approx: perChannel ? 'per-channel curves ignored (composite RGB used)' : undefined };
    }
    case 'hue/saturation': {
      const ranges = ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'] as const;
      const extra = ranges.some((r) => a[r] && (a[r]!.hue || a[r]!.saturation || a[r]!.lightness));
      if (a.colorize && a.colorization) return { adj: { kind: 'hueSaturation', hue: a.colorization.hue, saturation: a.colorization.saturation * 2 - 100, lightness: a.colorization.lightness, colorize: true }, approx: 'colorize mapping approximated' };
      const m = a.master ?? { hue: 0, saturation: 0, lightness: 0 };
      return { adj: { kind: 'hueSaturation', hue: m.hue, saturation: m.saturation, lightness: m.lightness, colorize: false }, approx: extra ? 'per-colour-range edits ignored (master used)' : undefined };
    }
    case 'color balance': {
      const v = (x?: { cyanRed: number; magentaGreen: number; yellowBlue: number }): [number, number, number] => (x ? [x.cyanRed, x.magentaGreen, x.yellowBlue] : [0, 0, 0]);
      return { adj: { kind: 'colorBalance', shadows: v(a.shadows), midtones: v(a.midtones), highlights: v(a.highlights) }, approx: 'luminosity preservation not modelled' };
    }
    case 'black & white':
      return { adj: { kind: 'blackWhite' }, approx: 'per-colour weights and tint ignored' };
    case 'invert':
      return { adj: { kind: 'invert' } };
    case 'posterize':
      return { adj: { kind: 'posterize', levels: a.levels ?? 4 } };
    case 'threshold':
      return { adj: { kind: 'threshold', level: a.level ?? 128 } };
    case 'gradient map': {
      if (a.gradientType !== 'solid' || !a.colorStops?.length) return { adj: null };
      const stops = a.colorStops.map((s) => ({ pos: s.location > 1 ? s.location / 4096 : s.location, color: colorOf(s.color) }));
      return { adj: { kind: 'gradientMap', stops: a.reverse ? stops.map((s) => ({ ...s, pos: 1 - s.pos })) : stops }, approx: 'midpoints/smoothness ignored' };
    }
    case 'vibrance':
      return { adj: { kind: 'vibrance', amount: a.vibrance ?? 0 }, approx: a.saturation ? 'saturation part ignored' : undefined };
    default:
      return { adj: null };
  }
}

function exportAdjustment(a: Adjustment): PsdAdjustment | null {
  switch (a.kind) {
    case 'brightnessContrast': return { type: 'brightness/contrast', brightness: Math.round(a.brightness), contrast: Math.round(a.contrast) } as PsdAdjustment;
    case 'levels': return { type: 'levels', channels: [{ shadowInput: a.inBlack, highlightInput: a.inWhite, shadowOutput: a.outBlack, highlightOutput: a.outWhite, midtoneInput: a.gamma }] };
    case 'curves': return { type: 'curves', channels: [a.points.map(([input, output]) => ({ input: Math.round(input), output: Math.round(output) }))] };
    case 'hueSaturation':
      return a.colorize
        ? { type: 'hue/saturation', colorize: true, colorization: { hue: Math.round(a.hue), saturation: Math.round((a.saturation + 100) / 2), lightness: Math.round(a.lightness) }, master: { hue: 0, saturation: 0, lightness: 0 } }
        : { type: 'hue/saturation', colorize: false, master: { hue: Math.round(a.hue), saturation: Math.round(a.saturation), lightness: Math.round(a.lightness) } };
    case 'colorBalance': {
      const v = (t: [number, number, number]) => ({ cyanRed: Math.round(t[0]), magentaGreen: Math.round(t[1]), yellowBlue: Math.round(t[2]) });
      return { type: 'color balance', shadows: v(a.shadows), midtones: v(a.midtones), highlights: v(a.highlights), preserveLuminosity: false };
    }
    case 'blackWhite': return { type: 'black & white', reds: 40, yellows: 60, greens: 40, cyans: 60, blues: 20, magentas: 80 };
    case 'invert': return { type: 'invert' };
    case 'posterize': return { type: 'posterize', levels: a.levels };
    case 'threshold': return { type: 'threshold', level: Math.round(a.level) };
    case 'gradientMap':
      return { type: 'gradient map', gradientType: 'solid', colorStops: a.stops.map((s) => ({ color: psdColor(s.color), location: s.pos, midpoint: 50 })), opacityStops: [{ opacity: 1, location: 0, midpoint: 50 }, { opacity: 1, location: 1, midpoint: 50 }], smoothness: 1 } as PsdAdjustment;
    case 'vibrance': return { type: 'vibrance', vibrance: Math.round(a.amount), saturation: 0 };
    default: return null;
  }
}

function importEffects(fx: LayerEffectsInfo, layerName: string, issues: PsdIssue[]): { effects: LayerEffects; rest: Partial<LayerEffectsInfo> } {
  const effects: LayerEffects = {};
  const rest: Partial<LayerEffectsInfo> = {};
  const ds = fx.dropShadow?.[0];
  if (ds) {
    effects.dropShadow = { enabled: ds.enabled !== false && !fx.disabled, color: colorOf(ds.color), opacity: ds.opacity ?? 0.75, distance: px(ds.distance, 5), angle: ds.angle ?? 120, size: px(ds.size, 5) };
    issues.push({ layer: layerName, feature: 'Drop shadow', status: 'approximated', detail: 'Rendered with the app\'s own shadow (spread/contour/noise ignored).' });
  }
  if (fx.outerGlow) {
    const og = fx.outerGlow;
    effects.outerGlow = { enabled: og.enabled !== false && !fx.disabled, color: colorOf(og.color, '#ffffff'), opacity: og.opacity ?? 0.75, size: px(og.size, 5) };
    issues.push({ layer: layerName, feature: 'Outer glow', status: 'approximated', detail: 'Rendered as a soft glow (technique/contour/gradient ignored).' });
  }
  const st = fx.stroke?.[0];
  if (st) {
    effects.stroke = { enabled: st.enabled !== false && !fx.disabled, size: px(st.size, 3), color: colorOf(st.color), opacity: st.opacity ?? 1, position: st.position ?? 'outside' };
    issues.push({ layer: layerName, feature: 'Stroke', status: st.fillType && st.fillType !== 'color' ? 'approximated' : 'supported', detail: st.fillType && st.fillType !== 'color' ? 'Gradient/pattern stroke rendered as a solid colour.' : 'Colour stroke.' });
  }
  const sf = fx.solidFill?.[0];
  if (sf) {
    effects.colorOverlay = { enabled: sf.enabled !== false && !fx.disabled, color: colorOf(sf.color), opacity: sf.opacity ?? 1, blend: FROM_PSD[sf.blendMode ?? 'normal'] ?? 'normal' };
    issues.push({ layer: layerName, feature: 'Color overlay', status: 'supported', detail: 'Colour overlay.' });
  }
  for (const key of ['innerShadow', 'innerGlow', 'bevel', 'satin', 'gradientOverlay', 'patternOverlay'] as const) {
    if (fx[key]) {
      (rest as Record<string, unknown>)[key] = fx[key];
      issues.push({ layer: layerName, feature: key.replace(/([A-Z])/g, ' $1').toLowerCase(), status: 'preserved', detail: 'Not rendered by the app, but written back on PSD export.' });
    }
  }
  if ((fx.dropShadow?.length ?? 0) > 1 || (fx.stroke?.length ?? 0) > 1 || (fx.solidFill?.length ?? 0) > 1) {
    issues.push({ layer: layerName, feature: 'Multiple effects of one kind', status: 'approximated', detail: 'Only the first instance of each effect is rendered.' });
  }
  return { effects, rest };
}

function exportEffects(fx: LayerEffects | undefined, preserved: Partial<LayerEffectsInfo> | undefined): LayerEffectsInfo | undefined {
  const out: LayerEffectsInfo = { ...(preserved ?? {}) };
  const units = (v: number) => ({ units: 'Pixels' as const, value: v });
  if (fx?.dropShadow) out.dropShadow = [{ enabled: fx.dropShadow.enabled, present: true, showInDialog: true, color: psdColor(fx.dropShadow.color), opacity: fx.dropShadow.opacity, distance: units(fx.dropShadow.distance), size: units(fx.dropShadow.size), angle: fx.dropShadow.angle, blendMode: 'multiply', useGlobalLight: false }];
  if (fx?.outerGlow) out.outerGlow = { enabled: fx.outerGlow.enabled, present: true, showInDialog: true, color: psdColor(fx.outerGlow.color), opacity: fx.outerGlow.opacity, size: units(fx.outerGlow.size), blendMode: 'screen' };
  if (fx?.stroke) out.stroke = [{ enabled: fx.stroke.enabled, present: true, showInDialog: true, size: units(fx.stroke.size), position: fx.stroke.position, fillType: 'color', color: psdColor(fx.stroke.color), opacity: fx.stroke.opacity, blendMode: 'normal' }];
  if (fx?.colorOverlay) out.solidFill = [{ enabled: fx.colorOverlay.enabled, present: true, showInDialog: true, color: psdColor(fx.colorOverlay.color), opacity: fx.colorOverlay.opacity, blendMode: TO_PSD[fx.colorOverlay.blend] ?? 'normal' }];
  return Object.keys(out).length ? out : undefined;
}

interface ImportCtx {
  buffers: Map<string, PixelBuffer>;
  issues: PsdIssue[];
  W: number;
  H: number;
  layers: number;
  groups: number;
}

function addBuffer(ctx: ImportCtx, data: Uint8ClampedArray, w: number, h: number): string {
  const id = newId('b');
  ctx.buffers.set(id, { width: w, height: h, data });
  return id;
}

function importMask(pl: PsdLayer, ctx: ImportCtx, name: string): LayerMask | undefined {
  const m = pl.mask;
  if (!m) return undefined;
  if (pl.vectorMask) ctx.issues.push({ layer: name, feature: 'Vector mask', status: 'unsupported', detail: 'Vector masks are ignored; the layer pixels are used as stored in the PSD.' });
  if (!m.imageData || m.fromVectorData) return undefined;
  const w = m.imageData.width, h = m.imageData.height;
  const src = to8bit(m.imageData);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const v = src[i * 4];
    data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
  }
  const x = (m.left ?? 0) + (m.positionRelativeToLayer ? pl.left ?? 0 : 0);
  const y = (m.top ?? 0) + (m.positionRelativeToLayer ? pl.top ?? 0 : 0);
  if (m.userMaskFeather) ctx.issues.push({ layer: name, feature: 'Mask feather', status: 'unsupported', detail: 'Mask feather (properties panel) is ignored.' });
  if (m.userMaskDensity !== undefined && m.userMaskDensity < 1) ctx.issues.push({ layer: name, feature: 'Mask density', status: 'unsupported', detail: 'Mask density is ignored.' });
  return { pixels: addBuffer(ctx, data, w, h), bounds: { x, y, w, h }, defaultValue: (m.defaultColor ?? 0) >= 128 ? 255 : 0, enabled: !m.disabled, linked: true };
}

function importLayer(pl: PsdLayer, ctx: ImportCtx): Layer | null {
  const name = pl.name ?? 'Layer';
  const blendIn = pl.blendMode ?? 'normal';
  let blend = FROM_PSD[blendIn];
  if (!blend) {
    blend = 'normal';
    ctx.issues.push({ layer: name, feature: `Blend mode "${blendIn}"`, status: 'approximated', detail: 'Not supported; rendered as Normal.' });
  }
  let opacity = pl.opacity ?? 1;
  const fill = (pl as { fillOpacity?: number }).fillOpacity;
  const hasFx = !!pl.effects;
  if (fill !== undefined && fill < 1) {
    if (hasFx) ctx.issues.push({ layer: name, feature: 'Fill opacity', status: 'approximated', detail: 'Fill opacity with effects is applied to the whole layer.' });
    opacity *= fill;
  }
  const base = baseLayer(name, { visible: !pl.hidden, opacity, blend, clip: !!pl.clipping, locked: !!pl.protected?.all });
  base.mask = importMask(pl, ctx, name);
  const preserved: Record<string, unknown> = {};
  if (pl.effects) {
    const { effects, rest } = importEffects(pl.effects, name, ctx.issues);
    base.effects = effects;
    if (Object.keys(rest).length) preserved.psdEffects = rest;
  }
  if (pl.children) {
    ctx.groups++;
    if (pl.effects) ctx.issues.push({ layer: name, feature: 'Group effects', status: 'unsupported', detail: 'Effects on groups are not rendered.' });
    const children = pl.children.map((c) => importLayer(c, ctx)).filter((x): x is Layer => !!x);
    return { ...base, type: 'group', children, collapsed: !pl.opened, preserved: Object.keys(preserved).length ? preserved : undefined };
  }
  ctx.layers++;
  if (pl.adjustment) {
    const { adj, approx } = importAdjustment(pl.adjustment);
    if (adj) {
      ctx.issues.push({ layer: name, feature: `Adjustment: ${pl.adjustment.type}`, status: approx ? 'approximated' : 'supported', detail: approx ?? 'Live adjustment layer.' });
      return { ...base, type: 'adjustment', adjustment: adj, preserved: Object.keys(preserved).length ? preserved : undefined };
    }
    ctx.issues.push({ layer: name, feature: `Adjustment: ${pl.adjustment.type}`, status: 'preserved', detail: 'Not rendered by the app (layer kept hidden); written back unchanged on PSD export.' });
    preserved.psdAdjustment = JSON.parse(JSON.stringify(pl.adjustment, (_k, v) => (v instanceof Uint8Array ? Array.from(v) : v)));
    const id = addBuffer(ctx, new Uint8ClampedArray(4), 1, 1);
    return { ...base, visible: false, name: `${name} [unsupported adjustment]`, type: 'raster', pixels: id, bounds: { x: 0, y: 0, w: 1, h: 1 }, preserved: { ...preserved, psdHidden: !!pl.hidden } };
  }
  const w = (pl.right ?? 0) - (pl.left ?? 0);
  const h = (pl.bottom ?? 0) - (pl.top ?? 0);
  if (pl.vectorFill && !pl.vectorMask && pl.vectorFill.type === 'color') {
    ctx.issues.push({ layer: name, feature: 'Solid colour fill layer', status: 'supported', detail: 'Imported as a fill layer.' });
    return { ...base, type: 'fill', fill: { kind: 'solid', color: colorOf(pl.vectorFill.color) }, preserved: Object.keys(preserved).length ? preserved : undefined };
  }
  const data = pl.imageData && w > 0 && h > 0 ? to8bit(pl.imageData) : new Uint8ClampedArray(4);
  const bw = pl.imageData && w > 0 ? pl.imageData.width : 1;
  const bh = pl.imageData && h > 0 ? pl.imageData.height : 1;
  const pixels = addBuffer(ctx, data, bw, bh);
  const bounds = { x: pl.left ?? 0, y: pl.top ?? 0, w: bw, h: bh };
  if (pl.text) {
    const st = pl.text.style ?? {};
    const tr = pl.text.transform ?? [1, 0, 0, 1, 0, 0];
    const just = pl.text.paragraphStyle?.justification ?? 'left';
    const spec = {
      text: pl.text.text, font: st.font?.name ?? 'Arial', size: Math.round((st.fontSize ?? 24) * Math.hypot(tr[0], tr[1])), weight: st.fauxBold ? 700 : 400, italic: !!st.fauxItalic,
      color: colorOf(st.fillColor, '#000000'), align: (just.includes('center') ? 'center' : just.includes('right') ? 'right' : 'left') as 'left' | 'center' | 'right',
      letterSpacing: (st.tracking ?? 0) / 1000 * (st.fontSize ?? 24), x: tr[4], y: tr[5], rotation: (Math.atan2(tr[1], tr[0]) * 180) / Math.PI,
    };
    preserved.psdText = JSON.parse(JSON.stringify(pl.text));
    preserved.psdTextSpec = JSON.parse(JSON.stringify(spec));
    ctx.issues.push({ layer: name, feature: 'Text layer', status: 'preserved', detail: 'Shown with Photoshop\'s rendered pixels; the original editable text is written back on PSD export unless you edit the text in the app.' });
    return { ...base, type: 'text', pixels, bounds, text: spec, preserved };
  }
  if (pl.placedLayer) {
    ctx.issues.push({ layer: name, feature: 'Smart object', status: 'rasterised', detail: 'Imported as pixels; the embedded/linked source is not editable here and is not written back.' });
  } else if (pl.vectorMask || pl.vectorFill) {
    ctx.issues.push({ layer: name, feature: 'Shape / vector layer', status: 'rasterised', detail: 'Imported as pixels as rendered by Photoshop.' });
  }
  return { ...base, type: 'raster', pixels, bounds, preserved: Object.keys(preserved).length ? preserved : undefined };
}

export interface PsdImportOptions {
  fileName: string;
  kind: DocumentKind;
}

export function importPsd(bytes: Uint8Array, opts: PsdImportOptions): PsdImportResult {
  ensureCanvas();
  const hdr = psdHeader(bytes);
  if (hdr.width > PSD_MAX_SIZE || hdr.height > PSD_MAX_SIZE) throw new Error(`Document is ${hdr.width}×${hdr.height}; the maximum supported size is ${PSD_MAX_SIZE}×${PSD_MAX_SIZE}. Resize it in Photoshop first.`);
  if (hdr.width < 1 || hdr.height < 1) throw new Error('Document has no pixels');
  const psd: Psd = readPsd(bytes, { useImageData: true, skipThumbnail: true, skipLinkedFilesData: true, totalMemoryLimit: 1.5 * 1024 * 1024 * 1024 });
  const ctx: ImportCtx = { buffers: new Map(), issues: [], W: psd.width, H: psd.height, layers: 0, groups: 0 };
  const mode = COLOR_MODES[psd.colorMode ?? 3] ?? 'Unknown';
  if (mode !== 'RGB' && mode !== 'Grayscale') ctx.issues.push({ layer: '(document)', feature: `${mode} colour mode`, status: 'approximated', detail: 'Converted to RGB without colour management.' });
  if ((psd.bitsPerChannel ?? 8) > 8) ctx.issues.push({ layer: '(document)', feature: `${psd.bitsPerChannel}-bit channels`, status: 'approximated', detail: 'Converted to 8 bits per channel (game textures are 8-bit).' });
  if (psd.artboards) ctx.issues.push({ layer: '(document)', feature: 'Artboards', status: 'unsupported', detail: 'Artboards are flattened into one canvas.' });

  const stacks: DocumentData['stacks'] = { color: [] };
  const top = psd.children ?? [];
  for (const pl of top) {
    const ch = pl.children ? CHANNEL_GROUPS[(pl.name ?? '').trim().toLowerCase()] : undefined;
    const layer = importLayer(pl, ctx);
    if (!layer) continue;
    if (ch && layer.type === 'group') {
      stacks[ch] = layer.children;
      ctx.issues.push({ layer: pl.name ?? '', feature: 'Channel group', status: 'supported', detail: `Imported into the ${ch} channel.` });
    } else stacks.color!.push(layer);
  }
  let composite: PixelBuffer | null = null;
  if (!top.length && psd.imageData) {
    // flat PSD without layers: use the composite as a single layer
    const id = addBuffer(ctx, to8bit(psd.imageData), psd.width, psd.height);
    stacks.color!.push({ ...baseLayer('Background'), type: 'raster', pixels: id, bounds: { x: 0, y: 0, w: psd.width, h: psd.height } });
  }
  if (psd.imageData) composite = { width: psd.width, height: psd.height, data: to8bit(psd.imageData) };

  const now = new Date().toISOString();
  const doc: DocumentData = {
    id: newId('d'),
    name: opts.fileName.replace(/\.(psd|psb)$/i, ''),
    kind: opts.kind,
    width: psd.width,
    height: psd.height,
    stacks,
    target: { weaponId: null, weaponName: null, camoSlot: null, image: null, specularImage: null },
    guides: [],
    meta: { author: '', description: `Imported from ${opts.fileName}`, createdAt: now, modifiedAt: now, tags: [] },
  };

  // fidelity: our render vs Photoshop's stored composite
  const fidelity = { compared: false, matchingPixels: 0, meanError: 0, note: '' };
  if (composite && top.length) {
    const ours = compositeStack(stacks.color!, { get: (id: string) => ctx.buffers.get(id) }, psd.width, psd.height);
    let match = 0, err = 0, counted = 0;
    const a = ours.data, b = composite.data;
    for (let i = 0; i < a.length; i += 4) {
      // compare colour over white like Photoshop's flattened preview would show transparency
      const aa = a[i + 3] / 255, ba = b[i + 3] / 255;
      let mx = 0;
      for (let c = 0; c < 3; c++) {
        const va = a[i + c] * aa + 255 * (1 - aa);
        const vb = b[i + c] * ba + 255 * (1 - ba);
        const d = Math.abs(va - vb);
        err += d;
        if (d > mx) mx = d;
      }
      counted++;
      if (mx <= 8) match++;
    }
    fidelity.compared = true;
    fidelity.matchingPixels = counted ? match / counted : 0;
    fidelity.meanError = counted ? err / (counted * 3) : 0;
    fidelity.note = fidelity.matchingPixels > 0.99 ? 'Matches Photoshop\'s composite.' : fidelity.matchingPixels > 0.9 ? 'Small differences from Photoshop\'s composite (see approximated features).' : 'Noticeable differences from Photoshop\'s composite; check the features listed below.';
  } else {
    fidelity.note = 'The file has no stored composite (Maximize Compatibility off), so rendering could not be compared.';
  }

  const report: PsdReport = {
    fileName: opts.fileName,
    width: psd.width,
    height: psd.height,
    bitsPerChannel: psd.bitsPerChannel ?? 8,
    colorMode: mode,
    psb: hdr.version === 2,
    layerCount: ctx.layers,
    groupCount: ctx.groups,
    issues: ctx.issues,
    fidelity,
  };
  return { doc, buffers: ctx.buffers, report, composite };
}

// ---------------------------------------------------------------- export

export interface PsdExportOptions {
  psb?: boolean;
  /** also write mask/specular/gloss stacks as hidden channel groups (default true) */
  channelGroups?: boolean;
}

function exportMask(m: LayerMask | undefined, src: PixelSource): PsdLayer['mask'] {
  if (!m) return undefined;
  const buf = src.get(m.pixels);
  if (!buf) return undefined;
  const data = new Uint8ClampedArray(buf.width * buf.height * 4);
  for (let i = 0; i < buf.width * buf.height; i++) {
    const v = buf.data[i * 4];
    data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
  }
  return { left: m.bounds.x, top: m.bounds.y, right: m.bounds.x + buf.width, bottom: m.bounds.y + buf.height, defaultColor: m.defaultValue, disabled: !m.enabled, imageData: { width: buf.width, height: buf.height, data } };
}

function exportLayer(l: Layer, src: PixelSource, W: number, H: number, notes: string[]): PsdLayer {
  const out: PsdLayer = {
    name: l.name,
    hidden: !l.visible,
    opacity: l.opacity,
    blendMode: l.type === 'group' ? TO_PSD[l.blend] ?? 'pass through' : l.blend === 'pass-through' ? 'normal' : TO_PSD[l.blend] ?? 'normal',
    clipping: l.clip,
    mask: exportMask(l.mask, src),
    effects: exportEffects(l.effects, l.preserved?.psdEffects as Partial<LayerEffectsInfo> | undefined),
  };
  if (l.locked) out.protected = { all: true };
  if (l.type === 'group') {
    out.opened = !l.collapsed;
    out.children = l.children.map((c) => exportLayer(c, src, W, H, notes));
    return out;
  }
  if (l.type === 'adjustment') {
    const adj = exportAdjustment(l.adjustment);
    if (adj) out.adjustment = adj;
    return out;
  }
  if (l.type === 'fill') {
    const f = fillValue(l.fill, W, H);
    const data = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const v = f(x, y);
        const i = (y * W + x) * 4;
        data[i] = v[0] * 255; data[i + 1] = v[1] * 255; data[i + 2] = v[2] * 255; data[i + 3] = v[3] * 255;
      }
    if (l.fill.kind === 'solid') out.vectorFill = { type: 'color', color: psdColor(l.fill.color) };
    else notes.push(`Gradient fill "${l.name}" was written as pixels.`);
    Object.assign(out, { left: 0, top: 0, right: W, bottom: H, imageData: { width: W, height: H, data } });
    return out;
  }
  // unsupported adjustments kept from an imported PSD
  if (l.preserved?.psdAdjustment) {
    out.adjustment = l.preserved.psdAdjustment as PsdAdjustment;
    out.name = l.name.replace(/ \[unsupported adjustment\]$/, '');
    out.hidden = !!l.preserved.psdHidden;
    return out;
  }
  const pl = l as PixelLayer;
  const { rect, buffer } = rasterizePixelLayer(pl, src);
  Object.assign(out, { left: rect.x, top: rect.y, right: rect.x + buffer.width, bottom: rect.y + buffer.height, imageData: { width: buffer.width, height: buffer.height, data: buffer.data } });
  if (pl.type === 'text' && pl.preserved?.psdText && JSON.stringify(pl.preserved.psdTextSpec) === JSON.stringify(pl.text)) {
    out.text = pl.preserved.psdText as PsdLayer['text'];
  } else if (pl.type === 'text') notes.push(`Text layer "${l.name}" was edited in the app and is written as pixels.`);
  if (pl.type === 'procedural' || pl.type === 'decal' || pl.type === 'shape') notes.push(`${pl.type[0].toUpperCase() + pl.type.slice(1)} layer "${l.name}" is written as pixels (its settings are kept only in .iw4camo projects).`);
  return out;
}

export function exportPsd(doc: DocumentData, src: PixelSource, opts: PsdExportOptions = {}): { bytes: Uint8Array; notes: string[] } {
  ensureCanvas();
  const W = doc.width, H = doc.height;
  const notes: string[] = [];
  const children: PsdLayer[] = (doc.stacks.color ?? []).map((l) => exportLayer(l, src, W, H, notes));
  if (opts.channelGroups !== false) {
    for (const ch of ['mask', 'specular', 'gloss'] as ChannelId[]) {
      const stack = doc.stacks[ch];
      if (!stack?.length) continue;
      children.push({ name: CHANNEL_GROUP_NAMES[ch], hidden: true, opened: false, blendMode: 'pass through', opacity: 1, children: stack.map((l) => exportLayer(l, src, W, H, notes)) });
    }
  }
  const comp = compositeStack(doc.stacks.color ?? [], src, W, H);
  const psd: Psd = { width: W, height: H, channels: 4, bitsPerChannel: 8, colorMode: 3, children, imageData: { width: W, height: H, data: comp.data } };
  const bytes = writePsdUint8Array(psd, { generateThumbnail: false, noBackground: true, psb: opts.psb });
  return { bytes, notes };
}

/** Reads a PSD and flattens it (for imports that just need an image). */
export function flattenPsd(bytes: Uint8Array): PixelBuffer {
  const r = importPsd(bytes, { fileName: 'image.psd', kind: 'camo' });
  if (r.composite) return r.composite;
  const store = new PixelStore();
  r.buffers.forEach((b, id) => store.set(id, b));
  const c = compositeStack(r.doc.stacks.color ?? [], store, r.doc.width, r.doc.height);
  return { width: c.width, height: c.height, data: c.data };
}

/** Graphics: upload a logo (with background removal), add stickers, place them on parts, edit them. */
import { useEffect, useMemo, useState } from 'react';
import type { DocSession } from '../engine/session';
import type { PixelBuffer } from '@shared/document/composite';
import type { DecalLayer, DecalSpec } from '@shared/document/model';
import { walkLayers } from '@shared/document/model';
import { encodePng } from '@shared/formats/png';
import { hasTransparency, limitSize, removeBackground, trimTransparent } from '@shared/design/imageTools';
import { rgbToHex } from '@shared/design/color';
import { api, errorMessage } from '../lib/api';
import { decodeImage } from '../engine/images';
import * as ops from '../engine/layerOps';
import { findDesign } from '../engine/design';
import { useSessionTick } from '../engine/hooks';
import { addDecalLayer } from '../viewport/Viewport3D';
import { useApp, useView } from '../state/app';
import { bakeFor, useModel, type ModelBinding } from '../state/model';
import { Button, Select, Slider, Toggle, cx } from '../ui/kit';
import { Chip, Note, PanelTitle, Swatch, useCreative, useDropTarget } from './common';
import { GRAPHICS } from './graphics';

export async function svgToBuffer(svg: string, size = 512): Promise<PixelBuffer> {
  return decodeImage(new TextEncoder().encode(svg.replace('<svg ', `<svg width="${size}" `)), 'graphic.svg').then((d) => d.buffer);
}

export function bufThumb(b: PixelBuffer, max = 96): string {
  const sc = Math.min(1, max / Math.max(b.width, b.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(b.width * sc));
  c.height = Math.max(1, Math.round(b.height * sc));
  const t = document.createElement('canvas');
  t.width = b.width;
  t.height = b.height;
  t.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(b.data), b.width, b.height), 0, 0);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(t, 0, 0, c.width, c.height);
  return c.toDataURL();
}

/** Texel rectangle of the largest UV island of a weapon part (skins only). */
export function partRect(binding: ModelBinding | null, part: string | null, W: number, H: number): { x: number; y: number; w: number; h: number } | null {
  if (!binding || !part) return null;
  const islands = binding.components.get(part);
  if (!islands?.length) return null;
  const bake = bakeFor(binding, W, H);
  const set = new Set(islands);
  const box = new Map<number, { n: number; x0: number; y0: number; x1: number; y1: number }>();
  for (let i = 0; i < bake.valid.length; i++) {
    if (bake.valid[i] !== 1) continue;
    const isl = bake.island[i];
    if (!set.has(isl)) continue;
    const x = i % W, y = (i / W) | 0;
    const b = box.get(isl);
    if (!b) box.set(isl, { n: 1, x0: x, y0: y, x1: x, y1: y });
    else { b.n++; b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y); }
  }
  let best: { n: number; x0: number; y0: number; x1: number; y1: number } | null = null;
  for (const b of box.values()) if (!best || b.n > best.n) best = b;
  return best ? { x: best.x0, y: best.y0, w: best.x1 - best.x0 + 1, h: best.y1 - best.y0 + 1 } : null;
}

/** Adds a graphic as an editable decal layer: centred on the tile (camo) or on the chosen part (skin). */
export function placeGraphic(s: DocSession, img: PixelBuffer, name: string, part: string | null, sizeFrac = 0.4): string | null {
  const W = s.doc.width, H = s.doc.height;
  const binding = useModel.getState().binding;
  const rect = s.doc.kind === 'skin' ? partRect(binding, part, W, H) : null;
  const longest = Math.max(img.width, img.height);
  let cx = W / 2, cy = H / 2, target = Math.min(W, H) * sizeFrac;
  if (rect) {
    cx = rect.x + rect.w / 2;
    cy = rect.y + rect.h / 2;
    target = Math.min(rect.w, rect.h) * 0.75;
  }
  if (s.channel !== 'color') s.setChannel('color');
  addDecalLayer(s, img, name, Math.round(cx), Math.round(cy), Math.max(0.01, target / longest), 0, false);
  const id = s.activeLayerId;
  useCreative.getState().set({ lastAction: 'logo' });
  return id;
}

export function decalLayers(s: DocSession): DecalLayer[] {
  const out: DecalLayer[] = [];
  walkLayers(s.doc.stacks.color ?? [], (l) => { if (l.type === 'decal') out.push(l); });
  return out;
}

interface PendingLogo {
  name: string;
  original: PixelBuffer;
  processed: PixelBuffer;
  removed: number;
  bg: [number, number, number] | null;
  tolerance: number;
  global: boolean;
}

function LogoCleanup({ p, onChange, onPlace, onCancel, saveToLibrary, setSaveToLibrary }: { p: PendingLogo; onChange: (p: PendingLogo) => void; onPlace: () => void; onCancel: () => void; saveToLibrary: boolean; setSaveToLibrary: (v: boolean) => void }) {
  const thumb = useMemo(() => bufThumb(p.processed, 160), [p.processed]);
  const rerun = (tolerance: number, global: boolean) => {
    if (!p.bg) return;
    const r = removeBackground(p.original, { tolerance, softness: 24, global, color: p.bg });
    onChange({ ...p, tolerance, global, processed: trimTransparent(r.buffer), removed: r.removed });
  };
  return (
    <div className="space-y-2 rounded-md border border-accent/50 bg-panel2 p-2" data-testid="logo-cleanup">
      <div className="text-[12px] font-semibold">Check your logo</div>
      <div className="flex gap-2">
        <img src={thumb} alt="" className="checker h-24 w-24 shrink-0 rounded border border-line object-contain" />
        <div className="min-w-0 flex-1 space-y-1 text-[11px] text-mute">
          <div className="truncate text-fg">{p.name}</div>
          <div>{p.processed.width}×{p.processed.height} px</div>
          {p.bg ? (
            <div>{p.removed ? `Background removed (${Math.round((p.removed / (p.original.width * p.original.height)) * 100)}% of the image).` : 'Background kept.'}</div>
          ) : (
            <div>Already transparent: nothing to remove.</div>
          )}
        </div>
      </div>
      {p.bg && (
        <>
          <div className="flex items-center gap-2 text-[11px]">
            <span className="text-mute">Background colour</span>
            <Swatch size="sm" color={rgbToHex(p.bg)} />
            <Button small onClick={() => onChange({ ...p, processed: trimTransparent(p.original, 0), removed: 0 })}>Keep background</Button>
          </div>
          <Slider label="How much to remove" value={p.tolerance} min={0} max={160} onChange={(v) => onChange({ ...p, tolerance: v })} onCommit={(v) => rerun(v, p.global)} />
          <Toggle label="Also inside the logo (e.g. holes in letters)" checked={p.global} onChange={(v) => rerun(p.tolerance, v)} />
        </>
      )}
      <Toggle label="Save to my graphics for other weapons" checked={saveToLibrary} onChange={setSaveToLibrary} />
      <div className="flex gap-1.5">
        <Button variant="primary" className="flex-1" onClick={onPlace} data-testid="place-logo">Put on weapon</Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

function GraphicEditor({ s, l }: { s: DocSession; l: DecalLayer }) {
  const [d, setD] = useState<DecalSpec>(l.decal);
  useEffect(() => setD(l.decal), [l.id, l.decal]);
  const W = s.doc.width;
  const longest = Math.max(...l.decal.sourceSize);
  const commit = (p: Partial<DecalSpec>, label = 'Edit graphic') => ops.updateDecal(s, l.id, p, label);
  const design = findDesign(s)?.spec;
  const colors = [...new Set([...(design?.base.palette ?? []), ...(design?.overlay?.palette ?? []), '#ffffff', '#111111'])].slice(0, 9);
  const sizePct = ((d.scale * longest) / W) * 100;
  return (
    <div className="space-y-2" data-testid="graphic-editor">
      <Slider label="Size" value={sizePct} min={2} max={150} unit="%" onChange={(v) => setD({ ...d, scale: (v / 100) * W / longest })} onCommit={(v) => commit({ scale: (v / 100) * W / longest }, 'Resize graphic')} />
      <Slider label="Turn" value={d.rotation} min={-180} max={180} unit="°" onChange={(v) => setD({ ...d, rotation: v })} onCommit={(v) => commit({ rotation: v }, 'Rotate graphic')} />
      <Slider label="Left / right" value={d.x} min={0} max={s.doc.width} onChange={(v) => setD({ ...d, x: v })} onCommit={(v) => commit({ x: v }, 'Move graphic')} />
      <Slider label="Up / down" value={d.y} min={0} max={s.doc.height} onChange={(v) => setD({ ...d, y: v })} onCommit={(v) => commit({ y: v }, 'Move graphic')} />
      <div>
        <div className="mb-1 text-[11px] text-mute">Colour</div>
        <div className="flex flex-wrap gap-1">
          <Swatch size="sm" color="transparent" title="Original colours" active={!d.tintAmount} onClick={() => commit({ tintAmount: 0 }, 'Graphic colour')}><span className="text-[9px] text-mute">✕</span></Swatch>
          {colors.map((c) => <Swatch key={c} size="sm" color={c} active={d.tintAmount > 0 && d.tint === c} onClick={() => commit({ tint: c, tintAmount: 1 }, 'Graphic colour')} />)}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-1">
        <Toggle label="Mirror" checked={d.mirrorX} onChange={(v) => commit({ mirrorX: v }, 'Mirror graphic')} />
        <Toggle label="Outline" checked={!!d.outline} onChange={(v) => commit({ outline: v ? { color: '#000000', width: 4 } : undefined }, 'Graphic outline')} />
        <Toggle label="Repeat" checked={d.repeat.enabled} title="Repeat the graphic over the whole texture" onChange={(v) => commit({ repeat: { ...d.repeat, enabled: v, spacingX: v ? Math.round(W * 0.05) : d.repeat.spacingX, spacingY: v ? Math.round(W * 0.05) : d.repeat.spacingY } }, 'Repeat graphic')} />
        <Toggle label="Shadow" checked={!!l.effects?.dropShadow?.enabled} onChange={(v) => s.updateLayer(l.id, (x) => { x.effects = { ...(x.effects ?? {}), dropShadow: { enabled: v, color: '#000000', opacity: 0.6, distance: Math.round(W / 256) + 2, angle: 135, size: Math.round(W / 256) + 2 } }; }, 'Graphic shadow')} />
      </div>
      <Slider label="Visibility" value={l.opacity} min={0} max={1} step={0.01} onChange={(v) => ops.previewLayer(s, l.id, (x) => { x.opacity = v; })} onCommit={(v) => ops.commitLayerPreview(s, l.id, (x) => { x.opacity = v; }, 'Graphic visibility')} />
      <div className="flex gap-1">
        <Button small icon="copy" onClick={() => ops.duplicateLayer(s, l.id)}>Duplicate</Button>
        <Button small icon="trash" onClick={() => ops.deleteLayer(s, l.id)}>Remove</Button>
      </div>
    </div>
  );
}

export function GraphicsPanel({ s }: { s: DocSession }) {
  useSessionTick(s, ['structure', 'history', 'meta']);
  const app = useApp();
  const binding = useModel((m) => m.binding);
  const selectedPart = useView((v) => v.selectedComponent);
  const c = useCreative();
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [lib, setLib] = useState<{ name: string }[]>([]);
  const [libThumbs, setLibThumbs] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<PendingLogo | null>(null);
  const [saveToLibrary, setSaveToLibrary] = useState(true);
  const [part, setPart] = useState<string>('');
  const [q, setQ] = useState('');
  const parts = s.doc.kind === 'skin' && binding ? [...binding.components.keys()].sort() : [];
  const placeOn = part || selectedPart || '';

  useEffect(() => {
    let live = true;
    void (async () => {
      for (const g of GRAPHICS) {
        try {
          const b = await svgToBuffer(g.svg, 96);
          if (!live) return;
          setThumbs((o) => ({ ...o, [g.name]: bufThumb(b, 64) }));
        } catch {
          /* skip a graphic the browser cannot render */
        }
      }
    })();
    return () => { live = false; };
  }, []);
  const refreshLib = () => void api.library.list('decals').then(setLib).catch(() => setLib([]));
  useEffect(refreshLib, []);
  useEffect(() => {
    for (const f of lib) {
      if (libThumbs[f.name]) continue;
      void api.library.read('decals', f.name).then((b) => decodeImage(b, f.name)).then((d) => setLibThumbs((o) => ({ ...o, [f.name]: bufThumb(d.buffer, 64) }))).catch(() => undefined);
    }
  }, [lib, libThumbs]);

  const startLogo = async (bytes: Uint8Array, name: string) => {
    await c.run('Loading logo', async () => {
      const img = limitSize((await decodeImage(bytes, name)).buffer, 2048);
      if (hasTransparency(img)) {
        setPending({ name, original: img, processed: trimTransparent(img), removed: 0, bg: null, tolerance: 40, global: false });
      } else {
        const r = removeBackground(img, { tolerance: 40, softness: 24 });
        setPending({ name, original: img, processed: trimTransparent(r.buffer), removed: r.removed, bg: r.color, tolerance: 40, global: false });
      }
    });
  };
  const uploadLogo = async () => {
    const files = await api.files.open({ title: 'Choose your logo', filters: [{ name: 'Images', extensions: ['png', 'svg', 'webp', 'jpg', 'jpeg', 'tga', 'dds', 'iwi', 'psd'] }] });
    if (files[0]) await startLogo(files[0].bytes, files[0].name);
  };
  useDropTarget('graphics', async (files) => {
    const f = files.find((x) => /\.(png|svg|webp|jpe?g|tga|dds|iwi|psd)$/i.test(x.name));
    if (f) await startLogo(new Uint8Array(await f.arrayBuffer()), f.name);
  });

  const placePending = async () => {
    if (!pending) return;
    placeGraphic(s, pending.processed, pending.name.replace(/\.[^.]+$/, ''), placeOn || null);
    if (saveToLibrary) {
      try {
        const png = encodePng({ width: pending.processed.width, height: pending.processed.height, data: pending.processed.data } as Parameters<typeof encodePng>[0]);
        await api.library.add('decals', pending.name.replace(/\.[^.]+$/, '') + '.png', png);
        refreshLib();
      } catch (err) {
        app.toast('warn', 'Logo placed, but not saved to your graphics', errorMessage(err));
      }
    }
    setPending(null);
    app.toast('ok', 'Logo added', 'Drag the sliders below to size and place it. Ctrl+Z removes it.');
  };

  const addSticker = (name: string, load: () => Promise<PixelBuffer>) => void c.run('Adding sticker', async () => {
    const img = await load();
    placeGraphic(s, trimTransparent(img), name, placeOn || null, 0.3);
  });

  const onWeapon = decalLayers(s);
  const active = s.activeLayer?.type === 'decal' ? (s.activeLayer as DecalLayer) : null;
  const shown = GRAPHICS.filter((g) => !q || `${g.name} ${g.tags}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="flex h-full flex-col" data-testid="graphics-panel" data-drop="graphics">
      <PanelTitle title="Graphics" hint="Add your logo, a sticker or an emblem. Drop an image anywhere on this panel." />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {pending ? (
          <LogoCleanup p={pending} onChange={setPending} onPlace={() => void placePending()} onCancel={() => setPending(null)} saveToLibrary={saveToLibrary} setSaveToLibrary={setSaveToLibrary} />
        ) : (
          <Button variant="primary" icon="import" className="w-full" disabled={!!c.busy} onClick={() => void uploadLogo()} data-testid="upload-logo">Upload logo</Button>
        )}
        {parts.length > 0 && (
          <Select label="Place on" value={placeOn} onChange={setPart} options={[{ value: '', label: 'Middle of the texture' }, ...parts.map((p) => ({ value: p, label: p }))]} title="New graphics are centred on this part of the weapon" />
        )}
        {s.doc.kind === 'camo' && <Note tone="game">A camo repeats over the whole weapon, so a graphic shows up several times. For one logo in one place, make a weapon skin.</Note>}

        {onWeapon.length > 0 && (
          <div>
            <div className="mb-1 text-[11px] font-semibold text-mute">On the weapon</div>
            <div className="flex flex-wrap gap-1">
              {onWeapon.map((l) => (
                <Chip key={l.id} active={active?.id === l.id} onClick={() => s.setActiveLayer(l.id)}>{l.name.replace(/^Decal: /, '')}</Chip>
              ))}
            </div>
          </div>
        )}
        {active && <GraphicEditor s={s} l={active} />}

        {lib.length > 0 && (
          <div>
            <div className="mb-1 text-[11px] font-semibold text-mute">My graphics</div>
            <div className="grid grid-cols-5 gap-1">
              {lib.map((f) => (
                <button key={f.name} title={f.name} className="checker aspect-square overflow-hidden rounded border border-line hover:border-accent" onClick={() => addSticker(f.name.replace(/\.[^.]+$/, ''), () => api.library.read('decals', f.name).then((b) => decodeImage(b, f.name)).then((d) => d.buffer))}>
                  {libThumbs[f.name] && <img src={libThumbs[f.name]} alt="" className="h-full w-full object-contain p-0.5" />}
                </button>
              ))}
            </div>
          </div>
        )}
        <div>
          <div className="mb-1 flex items-center gap-2">
            <span className="text-[11px] font-semibold text-mute">Stickers</span>
            <input className="h-6 flex-1 text-[11px]" placeholder="Search stickers" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="grid grid-cols-5 gap-1">
            {shown.map((g) => (
              <button key={g.name} title={g.name} data-testid={`sticker-${g.name.toLowerCase().replace(/\s+/g, '-')}`} className={cx('aspect-square overflow-hidden rounded border border-line bg-panel3 hover:border-accent')} onClick={() => addSticker(g.name, () => svgToBuffer(g.svg, 512))}>
                {thumbs[g.name] && <img src={thumbs[g.name]} alt={g.name} className="h-full w-full object-contain p-1" />}
              </button>
            ))}
          </div>
          <div className="mt-1 text-[10px] text-dim">Stickers are original artwork made for this app and free to use. Pick one, then colour it in “Colour” above.</div>
        </div>
      </div>
    </div>
  );
}


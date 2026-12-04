/**
 * Colours: edit the design's palette swatch by swatch, apply curated or generated palettes, take
 * colours from an image, or (for imported textures without a design) replace detected colours
 * with non-destructive "Recolour" adjustment layers that keep shading and texture.
 */
import { useMemo, useState } from 'react';
import type { DocSession } from '../engine/session';
import type { AdjustmentLayer, DocumentData } from '@shared/document/model';
import { baseLayer, findLayer } from '@shared/document/model';
import { HARMONY_LABELS, PALETTES, dominantColors, harmony, type Harmony } from '@shared/design/color';
import { recolorDesign } from '@shared/design/designer';
import { applyDesign, endPreview, findDesign, previewDoc, recolorDesignSlot } from '../engine/design';
import { useSessionTick } from '../engine/hooks';
import { decodeImage } from '../engine/images';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/app';
import { Button, ColorInput, Select, Slider, cx } from '../ui/kit';
import { Icon } from '../ui/icons';
import { Note, PaletteStrip, PanelTitle, Swatch, useCreative, useDropTarget } from './common';
import { chooseReference } from './Reference';
import { surprise } from './DesignPanel';

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'tga', 'dds', 'iwi', 'psd', 'tif', 'tiff', 'bmp', 'gif', 'svg'];

/** Dominant colours of an image file (for "match colours to an image" and reference images). */
export async function paletteFromFile(bytes: Uint8Array, name: string, n = 5): Promise<string[]> {
  const img = await decodeImage(bytes, name);
  return dominantColors(img.buffer.data, n).map((c) => c.color);
}

export async function applyPaletteToDesign(s: DocSession, colors: string[], label = 'Apply palette'): Promise<boolean> {
  const cur = findDesign(s);
  if (!cur) return false;
  await useCreative.getState().run('Recolouring', () => applyDesign(s, recolorDesign(cur.spec, colors), label));
  useCreative.getState().set({ lastAction: 'colors' });
  return true;
}

// ---------------------------------------------------------------- recolour adjustments (any document)

const RECOLOR_TAG = 'recolor';

function recolorLayers(d: DocumentData): AdjustmentLayer[] {
  return (d.stacks.color ?? []).filter((l): l is AdjustmentLayer => l.type === 'adjustment' && !!l.preserved?.[RECOLOR_TAG]);
}

/** Adds (or updates) a "Recolour A → B" adjustment at the top of the colour stack. */
function setRecolor(s: DocSession, from: string, to: string, tolerance: number, commit: boolean): void {
  const existing = recolorLayers(s.doc).find((l) => l.preserved?.[RECOLOR_TAG] === from);
  const mutate = (d: DocumentData) => {
    const stack = (d.stacks.color ??= []);
    const adjustment = { kind: 'selectiveColor' as const, from, to, tolerance, softness: Math.round(tolerance * 0.8) };
    if (existing) {
      const f = findLayer(stack, existing.id);
      if (f && f.layer.type === 'adjustment') f.layer.adjustment = adjustment;
    } else stack.push({ ...baseLayer(`Recolour ${from} → ${to}`, { preserved: { [RECOLOR_TAG]: from } }), type: 'adjustment', adjustment });
  };
  if (commit) {
    endPreview(s);
    s.commit(existing ? 'Change recolour' : 'Recolour', mutate, { channel: 'color' });
  } else previewDoc(s, mutate);
}

function DetectedColors({ s }: { s: DocSession }) {
  useSessionTick(s, ['history']);
  const [tolerance, setTolerance] = useState(25);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [refresh, setRefresh] = useState(0);
  // detected once (and on request), so the swatches keep naming the colours they replace
  const detected = useMemo(() => {
    const px = s.composite('color');
    return dominantColors(px, 7, { mergeBelow: 0.05 }).filter((c) => c.share > 0.01);
  }, [s, refresh]);
  const active = recolorLayers(s.doc);
  return (
    <div className="space-y-2">
      <div className="text-[11px] text-mute">Colours found in your texture. Pick a new colour for any of them; shading and texture stay.</div>
      <div className="space-y-1.5">
        {detected.map((c) => {
          const rec = active.find((l) => l.preserved?.[RECOLOR_TAG] === c.color);
          const to = targets[c.color] ?? (rec?.adjustment.kind === 'selectiveColor' ? rec.adjustment.to : c.color);
          return (
            <div key={c.color} className="flex items-center gap-2" data-testid="detected-color">
              <Swatch color={c.color} size="sm" title={`${c.color} · ${Math.round(c.share * 100)}% of the texture`} />
              <Icon name="chevronRight" size={12} className="text-dim" />
              <ColorInput compact value={to} onChange={(v) => { setTargets((t) => ({ ...t, [c.color]: v })); setRecolor(s, c.color, v, tolerance, false); }} onCommit={(v) => setRecolor(s, c.color, v, tolerance, true)} />
              <span className="flex-1 text-[10px] text-dim">{Math.round(c.share * 100)}%</span>
              {rec && <button className="text-[10px] text-mute hover:text-err" onClick={() => s.commit('Remove recolour', (d) => { d.stacks.color = (d.stacks.color ?? []).filter((l) => l.id !== rec.id); })}>reset</button>}
            </div>
          );
        })}
      </div>
      <button className="text-[11px] text-mute underline hover:text-fg" onClick={() => setRefresh((r) => r + 1)}>Find colours again</button>
      <Slider label="Similar colours" value={tolerance} min={5} max={80} onChange={setTolerance} title="How different a colour may be and still be replaced" />
    </div>
  );
}

function HueShift({ s }: { s: DocSession }) {
  useSessionTick(s, ['history']);
  const layer = (s.doc.stacks.color ?? []).find((l) => l.type === 'adjustment' && l.preserved?.hueShift) as AdjustmentLayer | undefined;
  const adj = layer?.adjustment.kind === 'hueSaturation' ? layer.adjustment : { kind: 'hueSaturation' as const, hue: 0, saturation: 0, lightness: 0, colorize: false };
  const set = (patch: Partial<typeof adj>, commit: boolean) => {
    const mutate = (d: DocumentData) => {
      const stack = (d.stacks.color ??= []);
      const f = layer ? findLayer(stack, layer.id) : null;
      if (f && f.layer.type === 'adjustment') f.layer.adjustment = { ...adj, ...patch };
      else stack.push({ ...baseLayer('Recolour everything', { preserved: { hueShift: true } }), type: 'adjustment', adjustment: { ...adj, ...patch } });
    };
    if (commit) {
      endPreview(s);
      s.commit('Recolour everything', mutate);
    } else previewDoc(s, mutate);
  };
  return (
    <div className="space-y-1.5">
      <Slider label="Hue" value={adj.hue} min={-180} max={180} onChange={(v) => set({ hue: v }, false)} onCommit={(v) => set({ hue: v }, true)} unit="°" />
      <Slider label="Saturation" value={adj.saturation} min={-100} max={100} onChange={(v) => set({ saturation: v }, false)} onCommit={(v) => set({ saturation: v }, true)} />
      <Slider label="Brightness" value={adj.lightness} min={-100} max={100} onChange={(v) => set({ lightness: v }, false)} onCommit={(v) => set({ lightness: v }, true)} />
      <label className="flex items-center gap-2 text-[11px] text-mute">
        <input type="checkbox" checked={adj.colorize} onChange={(e) => set({ colorize: e.target.checked }, true)} />
        Colourise (turns a grey design into one colour)
      </label>
    </div>
  );
}

export function ColorsPanel({ s }: { s: DocSession }) {
  useSessionTick(s, ['structure', 'history']);
  const c = useCreative();
  const app = useApp();
  const cur = findDesign(s);
  const [seedColor, setSeedColor] = useState('#ff7a1a');
  const [kind, setKind] = useState<Harmony>('complementary');
  const [group, setGroup] = useState<string>('Classic');
  const locked = new Set(c.locks.colorIndices ?? []);
  const toggleLock = (i: number) => c.set({ locks: { ...c.locks, colorIndices: locked.has(i) ? [...locked].filter((x) => x !== i) : [...locked, i] } });

  const fromImage = async (files?: { bytes: Uint8Array; name: string }[]) => {
    const list = files ?? (await api.files.open({ title: 'Choose an image to take colours from', filters: [{ name: 'Images', extensions: IMAGE_EXT }] }));
    if (!list.length) return;
    try {
      const cols = await paletteFromFile(list[0].bytes, list[0].name, 5);
      if (!cols.length) throw new Error('The image has no opaque pixels.');
      if (!(await applyPaletteToDesign(s, cols, `Colours from ${list[0].name}`))) {
        app.toast('info', 'Colours found', `${cols.join(', ')}. Apply a design first, then use these colours.`);
        setSeedColor(cols[0]);
      } else app.toast('ok', 'Colours taken from the image', list[0].name);
    } catch (err) {
      app.toast('err', 'Could not read the image', errorMessage(err));
    }
  };
  useDropTarget('palette', async (files) => {
    const f = files[0];
    if (!f) return;
    await fromImage([{ bytes: new Uint8Array(await f.arrayBuffer()), name: f.name }]);
  });

  const kits = app.settings.brandingKits.filter((k) => k.colors.length >= 2);
  const groups = [...new Set(PALETTES.map((p) => p.group))];

  return (
    <div className="flex h-full flex-col overflow-y-auto" data-testid="colors-panel" data-drop="palette">
      <PanelTitle title="Colours" hint="Change any colour. Locked colours stay when you shuffle." />
      <div className="space-y-4 p-3">
        {cur ? (
          <div className="space-y-2">
            <div className="text-[12px] font-medium">Your design's colours</div>
            <div className="space-y-1.5">
              {cur.spec.base.palette.map((col, i) => (
                <div key={i} className="flex items-center gap-2" data-testid="design-swatch">
                  <ColorInput compact value={col} onChange={(v) => recolorDesignSlot(s, 'base', i, v, { preview: true })} onCommit={(v) => recolorDesignSlot(s, 'base', i, v)} />
                  <span className="flex-1 truncate text-[11px] text-mute">{i === 0 ? 'Background' : `Colour ${i + 1}`}</span>
                  <button onClick={() => toggleLock(i)} title={locked.has(i) ? 'Unlock (shuffle may change it)' : 'Lock (shuffle keeps it)'} className={cx('rounded p-1', locked.has(i) ? 'text-accent' : 'text-dim hover:text-fg')}>
                    <Icon name={locked.has(i) ? 'lock' : 'unlock'} size={13} />
                  </button>
                </div>
              ))}
              {cur.spec.overlay && cur.spec.overlay.palette.slice(1).map((col, j) => (
                <div key={`o${j}`} className="flex items-center gap-2">
                  <ColorInput compact value={col} onChange={(v) => recolorDesignSlot(s, 'overlay', j + 1, v, { preview: true })} onCommit={(v) => recolorDesignSlot(s, 'overlay', j + 1, v)} />
                  <span className="flex-1 text-[11px] text-mute">Overlay colour {j + 1}</span>
                </div>
              ))}
            </div>
            <Button icon="shuffle" className="w-full" disabled={!!c.busy} onClick={() => void surprise(s, 'colors')} data-testid="shuffle-colors">Shuffle colours</Button>
          </div>
        ) : (
          <Note>No design on this weapon yet. Pick one in Design to edit its colours swatch by swatch, or recolour the texture below.</Note>
        )}

        <div className="space-y-2">
          <div className="text-[12px] font-medium">Make a palette from one colour</div>
          <div className="flex items-center gap-2">
            <ColorInput compact value={seedColor} onChange={setSeedColor} />
            <Select value={kind} onChange={setKind} options={(Object.keys(HARMONY_LABELS) as Harmony[]).map((k) => ({ value: k, label: HARMONY_LABELS[k] }))} className="flex-1" />
          </div>
          <PaletteStrip colors={harmony(seedColor, kind, 4)} />
          <Button small icon="check" disabled={!cur || !!c.busy} onClick={() => void applyPaletteToDesign(s, harmony(seedColor, kind, 4), `${HARMONY_LABELS[kind]} palette`)}>Use these colours</Button>
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className="flex-1 text-[12px] font-medium">Suggested palettes</span>
            <Select value={group} onChange={setGroup} options={[...(kits.length ? [{ value: 'Brand', label: 'My brand kits' }] : []), ...groups.map((g) => ({ value: g, label: g }))]} />
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {(group === 'Brand' ? kits.map((k) => ({ id: k.name, name: k.name, colors: k.colors })) : PALETTES.filter((p) => p.group === group)).map((p) => (
              <button key={p.id} disabled={!cur || !!c.busy} onClick={() => void applyPaletteToDesign(s, p.colors, `Palette: ${p.name}`)} className="rounded-md border border-line p-1 text-left hover:border-line2 disabled:opacity-40" data-testid={`palette-${p.id}`}>
                <PaletteStrip colors={p.colors} />
                <div className="mt-0.5 truncate text-[10px] text-mute">{p.name}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-[12px] font-medium">Match colours to an image</div>
          <div className="text-[11px] text-mute">Use a sneaker, a logo or a wallpaper: the main colours are picked out and put on your design. You can also drop an image here.</div>
          <div className="flex flex-wrap gap-1.5">
            <Button small icon="image" onClick={() => void fromImage()} data-testid="colors-from-image">Choose image…</Button>
            <Button small icon="eye" onClick={() => void chooseReference()} data-testid="open-reference" title="Keep a picture beside the weapon while you design, and pick colours from it">Keep a reference beside the weapon…</Button>
          </div>
        </div>

        <div className="space-y-2 border-t border-line pt-3">
          <div className="text-[12px] font-medium">Recolour the texture</div>
          <DetectedColors s={s} />
        </div>
        <div className="space-y-2 border-t border-line pt-3">
          <div className="text-[12px] font-medium">Shift all colours</div>
          <HueShift s={s} />
        </div>
      </div>
    </div>
  );
}

/** History, Decals and Weapon/Target panels. */
import { useEffect, useMemo, useState } from 'react';
import type { DocSession } from '../engine/session';
import { useSessionTick } from '../engine/hooks';
import { useApp, useTools, useView } from '../state/app';
import { bakeFor, islandMask, useModel } from '../state/model';
import { api, errorMessage } from '../lib/api';
import { decodeImage } from '../engine/images';
import * as ops from '../engine/layerOps';
import { Badge, Button, Empty, IconButton, Section, Select, cx } from '../ui/kit';
import { Icon } from '../ui/icons';
import type { PixelBuffer } from '@shared/document/composite';
import { IMAGE_NAME_RE } from '@shared/export/textures';
import { CATEGORY_LABELS } from '@shared/types';
import { hiddenJointIndices, hiddenTagsFor } from '@shared/game/attachments';

// ------------------------------------------------------------------ history

export function HistoryPanel({ s }: { s: DocSession }) {
  useSessionTick(s, ['history', 'structure']);
  const { labels, current } = s.history.list();
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="history-panel">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <button className={cx('flex w-full items-center gap-2 px-3 py-1.5 text-left', current === 0 ? 'bg-accent/15 text-fg' : 'text-mute hover:bg-panel2')} onClick={() => s.jumpTo(0)}>
          <Icon name="image" size={13} /> Opened
        </button>
        {labels.map((l, i) => (
          <button key={i} className={cx('flex w-full items-center gap-2 px-3 py-1.5 text-left', i + 1 === current ? 'bg-accent/15 text-fg' : i + 1 > current ? 'text-dim italic hover:bg-panel2' : 'text-mute hover:bg-panel2')} onClick={() => s.jumpTo(i + 1)}>
            <Icon name="history" size={13} /> <span className="flex-1 truncate">{l.label}</span><span className="text-[10px] text-dim">{new Date(l.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1 border-t border-line p-1">
        <IconButton icon="undo" title="Undo (Ctrl+Z)" disabled={!s.history.canUndo} onClick={() => s.undo()} />
        <IconButton icon="redo" title="Redo (Ctrl+Y)" disabled={!s.history.canRedo} onClick={() => s.redo()} />
        <div className="flex-1 text-right text-[11px] text-dim">{labels.length} steps</div>
        <Button small icon="history" onClick={() => useApp.getState().openDialog('versions')} disabled={!s.filePath} title={s.filePath ? 'Saved versions of this project' : 'Save the project to keep versions'}>Versions</Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ decals

/** Built-in decals drawn by this app (simple vector art, free to use). */
const BUILTIN: { name: string; svg: string }[] = [
  { name: 'Chevron', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M10 20 50 55 90 20v25L50 80 10 45z" fill="#fff"/></svg>' },
  { name: 'Star', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="m50 5 13 30 32 3-24 21 7 32-28-17-28 17 7-32L5 38l32-3z" fill="#fff"/></svg>' },
  { name: 'Hazard stripes', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60"><defs><clipPath id="c"><rect width="200" height="60" rx="4"/></clipPath></defs><g clip-path="url(#c)"><rect width="200" height="60" fill="#111"/><g fill="#ffb000">' + Array.from({ length: 9 }, (_, i) => `<path d="M${i * 30 - 30} 60 L${i * 30} 0 H${i * 30 + 15} L${i * 30 - 15} 60z"/>`).join('') + '</g></g></svg>' },
  { name: 'Crosshair', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" stroke="#fff" stroke-width="6"><circle cx="50" cy="50" r="32"/><path d="M50 4v30M50 66v30M4 50h30M66 50h30"/></svg>' },
  { name: 'Arrow', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60"><path d="M0 20h60V0l40 30-40 30V40H0z" fill="#fff"/></svg>' },
  { name: 'Roundel', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#fff"/><circle cx="50" cy="50" r="30" fill="#000"/><circle cx="50" cy="50" r="14" fill="#fff"/></svg>' },
  { name: 'Warning triangle', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 90"><path d="M50 4 96 86H4z" fill="#ffb000" stroke="#111" stroke-width="5" stroke-linejoin="round"/><path d="M47 30h6l-1 30h-4zM50 66a4 4 0 1 1 0 8 4 4 0 0 1 0-8z" fill="#111"/></svg>' },
  { name: 'Tally marks', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 70" stroke="#fff" stroke-width="7" stroke-linecap="round"><path d="M15 8v54M32 8v54M49 8v54M66 8v54M8 54 76 16"/></svg>' },
  { name: 'Number 01', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"><text x="60" y="66" font-family="Bahnschrift, Arial Black, sans-serif" font-weight="800" font-size="72" text-anchor="middle" fill="#fff">01</text></svg>' },
  { name: 'Wings', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 60"><path d="M80 20c-20-14-50-18-78-12 14 4 22 8 30 14-10 0-18 2-26 6 16 0 30 2 40 8-6 2-12 4-16 8 20-2 36 0 50 6 14-6 30-8 50-6-4-4-10-6-16-8 10-6 24-8 40-8-8-4-16-6-26-6 8-6 16-10 30-14-28-6-58-2-78 12z" fill="#fff"/><circle cx="80" cy="30" r="9" fill="#fff"/></svg>' },
];

async function svgToBuffer(svg: string, size = 512): Promise<PixelBuffer> {
  return decodeImage(new TextEncoder().encode(svg.replace('<svg ', `<svg width="${size}" `)), 'decal.svg').then((d) => d.buffer);
}

function bufThumb(b: PixelBuffer): string {
  const c = document.createElement('canvas');
  const sc = Math.min(1, 96 / Math.max(b.width, b.height));
  c.width = Math.max(1, Math.round(b.width * sc));
  c.height = Math.max(1, Math.round(b.height * sc));
  const t = document.createElement('canvas');
  t.width = b.width;
  t.height = b.height;
  t.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(b.data), b.width, b.height), 0, 0);
  c.getContext('2d')!.drawImage(t, 0, 0, c.width, c.height);
  return c.toDataURL();
}

interface DecalItem {
  name: string;
  thumb: string;
  load: () => Promise<PixelBuffer>;
  removable?: boolean;
}

export function DecalsPanel() {
  const t = useTools();
  const toast = useApp((a) => a.toast);
  const [items, setItems] = useState<DecalItem[]>([]);
  const [lib, setLib] = useState<{ name: string }[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});

  useEffect(() => {
    void Promise.all(BUILTIN.map(async (d) => ({ name: d.name, thumb: bufThumb(await svgToBuffer(d.svg, 128)), load: () => svgToBuffer(d.svg, 512) }))).then(setItems);
  }, []);
  const refreshLib = () => void api.library.list('decals').then(setLib).catch(() => setLib([]));
  useEffect(refreshLib, []);
  useEffect(() => {
    for (const f of lib) {
      if (thumbs[f.name]) continue;
      void api.library.read('decals', f.name).then((b) => decodeImage(b, f.name)).then((d) => setThumbs((o) => ({ ...o, [f.name]: bufThumb(d.buffer) }))).catch(() => undefined);
    }
  }, [lib, thumbs]);

  const choose = async (name: string, load: () => Promise<PixelBuffer>) => {
    try {
      const img = await load();
      t.set({ decalImage: img, decalName: name, tool: 'decal' });
      toast('info', `Decal: ${name}`, 'Click on the 2D texture to place it, or on the 3D model to project it.');
    } catch (err) {
      toast('err', 'Could not load decal', errorMessage(err));
    }
  };

  const importDecal = async () => {
    const files = await api.files.open({ title: 'Import decal images', filters: [{ name: 'Images', extensions: ['png', 'svg', 'webp', 'jpg', 'jpeg', 'tga', 'dds', 'iwi', 'psd'] }], multi: true });
    for (const f of files) {
      try {
        await decodeImage(f.bytes, f.name); // validate before storing
        await api.library.add('decals', f.name, f.bytes);
      } catch (err) {
        toast('err', `Could not import ${f.name}`, errorMessage(err));
      }
    }
    refreshLib();
  };

  return (
    <div className="h-full overflow-y-auto" data-testid="decals-panel">
      <Section title="Current decal" icon="decal">
        {t.decalImage ? (
          <div className="flex items-center gap-2">
            <img src={bufThumb(t.decalImage)} alt="" className="checker h-12 w-12 rounded border border-line object-contain" />
            <div className="min-w-0 flex-1">
              <div className="truncate">{t.decalName}</div>
              <div className="text-[11px] text-dim">{t.decalImage.width}×{t.decalImage.height}</div>
            </div>
          </div>
        ) : (
          <div className="text-[11px] text-mute">Pick a decal below. Logos and emblems you import are stored in your decal library.</div>
        )}
      </Section>
      <Section title="My decals" icon="folder" actions={<IconButton icon="import" title="Import decal images" onClick={() => void importDecal()} />}>
        {lib.length === 0 && <div className="text-[11px] text-mute">No decals yet. Import PNG/SVG logos with the import button.</div>}
        <div className="grid grid-cols-3 gap-1.5">
          {lib.map((f) => (
            <div key={f.name} className="group relative">
              <button title={f.name} onClick={() => void choose(f.name, () => api.library.read('decals', f.name).then((b) => decodeImage(b, f.name)).then((d) => d.buffer))} className={cx('checker aspect-square w-full overflow-hidden rounded border', t.decalName === f.name ? 'border-accent' : 'border-line hover:border-line2')}>
                {thumbs[f.name] && <img src={thumbs[f.name]} alt="" className="h-full w-full object-contain p-1" />}
              </button>
              <button className="absolute right-0.5 top-0.5 hidden rounded bg-black/70 px-1 text-[10px] text-err group-hover:block" onClick={() => void api.library.remove('decals', f.name).then(refreshLib)} title="Remove from library">×</button>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Built-in" icon="star">
        <div className="grid grid-cols-3 gap-1.5">
          {items.map((d) => (
            <button key={d.name} title={d.name} onClick={() => void choose(d.name, d.load)} className={cx('checker aspect-square overflow-hidden rounded border', t.decalName === d.name ? 'border-accent' : 'border-line hover:border-line2')} data-testid={`decal-${d.name}`}>
              <img src={d.thumb} alt={d.name} className="h-full w-full object-contain p-1" />
            </button>
          ))}
        </div>
      </Section>
      <BrandingSection />
    </div>
  );
}

function BrandingSection() {
  const settings = useApp((a) => a.settings);
  const t = useTools();
  const kits = settings.brandingKits;
  const save = async () => {
    const name = await useApp.getState().askText('New brand kit', 'Name of the brand kit', `Kit ${kits.length + 1}`, 'Save');
    if (!name) return;
    let logo: string | undefined;
    if (t.decalImage) logo = bufThumb(t.decalImage).length < 400_000 ? (() => {
      const c = document.createElement('canvas');
      c.width = t.decalImage!.width;
      c.height = t.decalImage!.height;
      c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(t.decalImage!.data), c.width, c.height), 0, 0);
      return c.toDataURL('image/png');
    })() : undefined;
    void useApp.getState().updateSettings({ brandingKits: [...kits, { name, colors: [t.primary, t.secondary], logoDataUrl: logo, font: t.font }] });
  };
  const apply = async (k: (typeof kits)[number]) => {
    t.set({ primary: k.colors[0] ?? t.primary, secondary: k.colors[1] ?? t.secondary, font: k.font ?? t.font });
    if (k.logoDataUrl) {
      const bytes = Uint8Array.from(atob(k.logoDataUrl.split(',')[1] ?? ''), (c) => c.charCodeAt(0));
      const d = await decodeImage(bytes, `${k.name}.png`);
      t.set({ decalImage: d.buffer, decalName: `${k.name} logo` });
    }
  };
  return (
    <Section title="Branding kits" icon="palette" defaultOpen={false}>
      <div className="text-[11px] text-mute">A kit stores your team colours, font and logo (the current decal) for quick reuse.</div>
      <Button small icon="plus" onClick={() => void save()}>Save current colours + decal</Button>
      {kits.map((k, i) => (
        <div key={i} className="flex items-center gap-1">
          <button className="flex flex-1 items-center gap-1 rounded px-1 py-0.5 hover:bg-panel3" onClick={() => void apply(k)}>
            {k.colors.map((c, j) => <span key={j} className="h-3.5 w-3.5 rounded-sm border border-line" style={{ background: c }} />)}
            <span className="truncate">{k.name}</span>
          </button>
          <IconButton icon="close" size={11} className="h-5 w-5" title="Delete kit" onClick={() => void useApp.getState().updateSettings({ brandingKits: kits.filter((_, j) => j !== i) })} />
        </div>
      ))}
    </Section>
  );
}

// ------------------------------------------------------------------ weapon / target

export function WeaponPanel({ s }: { s: DocSession }) {
  useSessionTick(s);
  const index = useApp((a) => a.index);
  const binding = useModel((m) => m.binding);
  const customModel = useModel((m) => m.customModel);
  const view = useView();
  const weapon = index?.weapons.find((w) => w.id === s.doc.target.weaponId) ?? null;
  const [imgName, setImgName] = useState(s.doc.target.image ?? '');
  useEffect(() => setImgName(s.doc.target.image ?? ''), [s.doc.target.image]);
  // components whose islands all hang off hidden attachment bones are listed last, dimmed
  const comps = useMemo(() => {
    if (!binding) return [];
    const w = binding.generic ? null : binding.weapon;
    const hidden = w ? hiddenJointIndices(binding.model.jointNames, binding.model.jointParents, hiddenTagsFor(w, view.attachments)) : new Set<number>();
    return [...binding.components.entries()]
      .map(([label, islands]) => ({ label, islands, shown: islands.some((i) => !hidden.has(binding.islandJoints[i] ?? -1)) }))
      .sort((a, b) => Number(b.shown) - Number(a.shown) || b.islands.length - a.islands.length);
  }, [binding, view.attachments]);
  const t = s.doc.target;
  const setTarget = (p: Partial<typeof t>, label = 'Change target') => s.commit(label, (d) => { d.target = { ...d.target, ...p }; }, { invalidate: { x: 0, y: 0, w: 1, h: 1 } });
  const weaponsSorted = useMemo(() => (index ? [...index.weapons].sort((a, b) => a.displayName.localeCompare(b.displayName)) : []), [index]);

  const selectComponent = (label: string) => {
    view.set({ selectedComponent: view.selectedComponent === label ? null : label, highlightIslands: [] });
  };
  const asSelection = (label: string) => {
    if (!binding || s.doc.kind !== 'skin') return;
    const bake = bakeFor(binding, s.doc.width, s.doc.height);
    s.bake = bake;
    ops.selectionFromMask(s, islandMask(bake, binding.components.get(label) ?? []));
  };

  return (
    <div className="h-full overflow-y-auto" data-testid="weapon-panel">
      <Section title="Document" icon="image">
        <div className="flex items-center gap-2">
          <Badge tone="accent">{s.doc.kind === 'camo' ? 'Camo tile' : 'Weapon texture'}</Badge>
          <span className="text-[11px] text-mute">{s.doc.width}×{s.doc.height}</span>
        </div>
        <Select label="Kind" value={s.doc.kind} onChange={(k) => s.commit('Change document kind', (d) => { d.kind = k; })} options={[{ value: 'camo', label: 'Camo tile (detail map)' }, { value: 'skin', label: 'Weapon texture (colour map)' }]} title="Camo tiles replace weapon_camo_* detail maps; weapon textures replace a weapon's colour map" />
        {index ? (
          <Select
            label={s.doc.kind === 'camo' ? 'Preview weapon' : 'Weapon'}
            value={t.weaponId ?? ''}
            onChange={(id) => { const w = index.weapons.find((x) => x.id === id); setTarget({ weaponId: id || null, weaponName: w?.displayName ?? null }, 'Change weapon'); }}
            options={[{ value: '', label: '— none (generic model) —' }, ...weaponsSorted.map((w) => ({ value: w.id, label: `${w.displayName} (${CATEGORY_LABELS[w.category]})` }))]}
          />
        ) : (
          <div className="text-[11px] text-warn">No weapon database: the 3D preview uses a generic stand-in model. Run setup to use your game's weapons.</div>
        )}
        {s.doc.kind === 'camo' && weapon && (
          <Select label="Camo slot" value={t.camoSlot ?? ''} onChange={(id) => { const slot = weapon.camoSlots.find((x) => x.id === id); setTarget({ camoSlot: id || null, image: slot?.detailImage ?? (id ? `weapon_camo_${id}` : null) }, 'Change camo slot'); }}
            options={[{ value: '', label: '— choose —' }, ...weapon.camoSlots.map((c) => ({ value: c.id, label: `${c.name} → ${c.detailImage}` }))]} />
        )}
        {s.doc.kind === 'skin' && weapon && (
          <Select label="Texture" value={t.image ?? ''} onChange={(img) => { const m = weapon.materials.find((x) => x.textures.some((q) => q.semantic === 'colorMap' && q.image === img)); setTarget({ image: img || null, specularImage: m?.textures.find((q) => q.semantic === 'specularMap')?.image ?? null }, 'Change target texture'); }}
            options={[{ value: '', label: '— choose —' }, ...[...new Set(weapon.materials.flatMap((m) => m.textures.filter((q) => q.semantic === 'colorMap' && !q.image.startsWith('$')).map((q) => q.image)))].map((i) => ({ value: i, label: i }))]} />
        )}
        <label className="flex items-center gap-2">
          <span className="w-24 shrink-0 text-mute">Game image</span>
          <input className={cx('flex-1 font-mono', imgName && !IMAGE_NAME_RE.test(imgName) && '!border-err')} value={imgName} onChange={(e) => setImgName(e.target.value.toLowerCase())} onBlur={() => imgName !== (t.image ?? '') && setTarget({ image: imgName || null }, 'Rename target image')} placeholder="weapon_camo_red_tiger" />
        </label>
        {s.doc.kind === 'skin' && (
          <label className="flex items-center gap-2">
            <span className="w-24 shrink-0 text-mute">Spec image</span>
            <input className="flex-1 font-mono" defaultValue={t.specularImage ?? ''} key={t.specularImage ?? ''} onBlur={(e) => e.target.value !== (t.specularImage ?? '') && setTarget({ specularImage: e.target.value.toLowerCase() || null }, 'Rename spec image')} placeholder="(optional)" />
          </label>
        )}
        {s.importNotes.length > 0 && (
          <div className="rounded border border-warn/40 bg-warn/10 p-2 text-[11px] text-warn">
            {s.importNotes.slice(0, 6).map((n, i) => <div key={i}>{n}</div>)}
            {s.importNotes.length > 6 && <div>… and {s.importNotes.length - 6} more</div>}
          </div>
        )}
      </Section>
      <Section title="3D preview model" icon="cube">
        <div className="text-[11px] text-mute">{binding?.label ?? 'Loading…'}</div>
        {customModel && <Button small onClick={() => useModel.getState().set({ customModel: null })}>Use the weapon model again</Button>}
        {weapon && weapon.camoSlots.length > 0 && (
          <div className="text-[11px] text-dim">Camo slots: {weapon.camoSlots.map((c) => c.name).join(', ')}</div>
        )}
      </Section>
      <Section title="Components" icon="component">
        {!binding && <Empty icon="cube" title="No model">The model is still loading.</Empty>}
        {binding && comps.length === 0 && <div className="text-[11px] text-mute">This model has no separable UV islands.</div>}
        {comps.map(({ label, islands, shown }) => (
          <div key={label} title={shown ? undefined : 'Attachment not shown on the model (choose it under Attachments in the 3D view)'} className={cx('flex items-center gap-1 rounded px-1', !shown && 'opacity-45', view.selectedComponent === label ? 'bg-accent/15' : view.hoverComponent === label ? 'bg-panel2' : '')}
            onPointerEnter={() => view.set({ hoverComponent: label })} onPointerLeave={() => view.set({ hoverComponent: null })}>
            <button className="flex-1 truncate py-1 text-left" onClick={() => selectComponent(label)} data-testid="component-row">{label}</button>
            <span className="text-[10px] text-dim">{shown ? '' : 'hidden · '}{islands.length} island{islands.length === 1 ? '' : 's'}</span>
            {s.doc.kind === 'skin' && <IconButton icon="select" size={13} className="h-6 w-6" title="Make a selection from this component (2D)" onClick={() => asSelection(label)} />}
          </div>
        ))}
        {view.selectedComponent && <div className="pt-1 text-[11px] text-dim">Tip: enable “Only selected part” in the brush options to paint just the {view.selectedComponent.toLowerCase()}.</div>}
      </Section>
    </div>
  );
}

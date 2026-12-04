/** Design library: browse, search, favourite and apply designs; Surprise me; Smart designer; mixer. */
import { useMemo, useState } from 'react';
import type { DocSession } from '../engine/session';
import { DESIGN_CATEGORIES, DESIGN_MAP, DESIGN_PRESETS, searchDesigns, similarDesigns, type DesignCategory, type DesignPreset } from '@shared/design/presets';
import { randomizeDesign, type RandomLevel, type RandomTarget } from '@shared/design/designer';
import { sanitizeDesign, type DesignSpec } from '@shared/design/spec';
import { applyDesign, findDesign } from '../engine/design';
import { useSessionTick } from '../engine/hooks';
import { useApp } from '../state/app';
import { Button, Select, cx } from '../ui/kit';
import { Icon } from '../ui/icons';
import { Chip, DesignThumb, Note, PanelTitle, useCreative } from './common';
import { waitForBinding } from './actions';

export const LEVELS: { value: RandomLevel; label: string }[] = [
  { value: 'subtle', label: 'Subtle' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'creative', label: 'Creative' },
  { value: 'chaotic', label: 'Chaotic' },
];

/** Applies a design with busy state and a one-line undo hint. */
export async function pickDesign(s: DocSession, spec: DesignSpec, label?: string): Promise<void> {
  const c = useCreative.getState();
  await c.run('Applying design', async () => {
    // weapon skins follow the 3D surface: wait for the model if it is still loading
    if (s.doc.kind === 'skin') await waitForBinding(s, 15000);
    await applyDesign(s, spec, label);
    c.set({ lastAction: 'design' });
  });
}

export async function surprise(s: DocSession, target: RandomTarget = 'all'): Promise<void> {
  const c = useCreative.getState();
  const cur = findDesign(s)?.spec ?? null;
  const spec = randomizeDesign(cur, target, c.level, c.locks, Math.floor(Math.random() * 2 ** 31));
  await pickDesign(s, spec, target === 'all' ? 'Surprise me' : `Shuffle ${target}`);
}

function DesignCard({ p, onPick, active }: { p: DesignPreset; onPick: () => void; active: boolean }) {
  const fav = useApp((a) => a.settings.favoriteDesigns.includes(p.id));
  const toggle = () => {
    const app = useApp.getState();
    const f = app.settings.favoriteDesigns;
    void app.updateSettings({ favoriteDesigns: fav ? f.filter((x) => x !== p.id) : [...f, p.id] });
  };
  return (
    <div className={cx('group relative overflow-hidden rounded-md border bg-panel2', active ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-line2')}>
      <button type="button" className="block w-full text-left focus-ring" onClick={onPick} title={`${p.name}: ${p.tags.slice(1).join(', ')}`} data-testid={`design-${p.id}`}>
        <DesignThumb spec={p.spec} className="aspect-square w-full" />
        <div className="truncate px-1.5 py-1 text-[11px]">{p.name}</div>
      </button>
      <button type="button" onClick={toggle} title={fav ? 'Remove from favourites' : 'Add to favourites'} className={cx('absolute right-1 top-1 rounded bg-black/50 p-0.5', fav ? 'text-accent' : 'text-white/70 opacity-0 group-hover:opacity-100')}>
        <Icon name="star" size={12} fill={fav ? 'currentColor' : 'none'} />
      </button>
    </div>
  );
}

/** The searchable grid of all designs (also used on the home screen). */
export function DesignGallery({ onPick, activeId, columns = 3, initialCategory = 'all' }: { onPick: (p: DesignPreset) => void; activeId?: string | null; columns?: number; initialCategory?: DesignCategory | 'all' | 'favorites' | 'recent' | 'mine' }) {
  const settings = useApp((a) => a.settings);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<DesignCategory | 'all' | 'favorites' | 'recent' | 'mine'>(initialCategory);
  const mine = useMemo<DesignPreset[]>(() => settings.customDesigns.flatMap((raw, i) => {
    const spec = sanitizeDesign(raw);
    return spec ? [{ id: `mine-${i}`, name: spec.name, category: 'modern' as DesignCategory, tags: ['mine'], spec }] : [];
  }), [settings.customDesigns]);
  const list = useMemo(() => {
    let l: DesignPreset[] = cat === 'mine' ? mine : [...DESIGN_PRESETS];
    if (cat === 'favorites') l = settings.favoriteDesigns.map((id) => DESIGN_MAP.get(id)).filter((x): x is DesignPreset => !!x);
    else if (cat === 'recent') l = settings.recentDesigns.map((id) => DESIGN_MAP.get(id)).filter((x): x is DesignPreset => !!x);
    else if (cat !== 'all' && cat !== 'mine') l = l.filter((p) => p.category === cat);
    return searchDesigns(q, l);
  }, [q, cat, mine, settings.favoriteDesigns, settings.recentDesigns]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 px-3 pt-2">
        <div className="relative">
          <Icon name="search" size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-dim" />
          <input className="w-full !pl-7" placeholder={`Search ${DESIGN_PRESETS.length} designs: tiger, gold, neon, marble…`} value={q} onChange={(e) => setQ(e.target.value)} data-testid="design-search" />
        </div>
        <div className="flex gap-1 overflow-x-auto pb-1">
          <Chip active={cat === 'all'} onClick={() => setCat('all')}>All</Chip>
          <Chip active={cat === 'favorites'} onClick={() => setCat('favorites')}>★ Favourites</Chip>
          <Chip active={cat === 'recent'} onClick={() => setCat('recent')}>Recent</Chip>
          {mine.length > 0 && <Chip active={cat === 'mine'} onClick={() => setCat('mine')}>My designs</Chip>}
          {DESIGN_CATEGORIES.map((c) => <Chip key={c.id} active={cat === c.id} onClick={() => setCat(c.id)} title={c.blurb} testId={`design-cat-${c.id}`}>{c.label}</Chip>)}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {list.length === 0 && (
          <div className="py-8 text-center text-[12px] text-mute">
            {cat === 'favorites' ? 'No favourites yet. Hover a design and click its star.' : cat === 'recent' ? 'Designs you apply show up here.' : 'No design matches. Try “red”, “carbon” or “space”.'}
          </div>
        )}
        <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {list.map((p) => <DesignCard key={p.id} p={p} active={activeId === p.id} onPick={() => onPick(p)} />)}
        </div>
      </div>
    </div>
  );
}

export function DesignPanel({ s }: { s: DocSession }) {
  useSessionTick(s, ['structure', 'history']);
  const c = useCreative();
  const app = useApp();
  const cur = findDesign(s);
  const preset = cur?.spec.presetId ? DESIGN_MAP.get(cur.spec.presetId) ?? null : null;
  const similar = useMemo(() => (preset ? similarDesigns(preset, 6) : []), [preset]);
  const saveMine = () => {
    if (!cur) return;
    const list = [...app.settings.customDesigns, { ...cur.spec, name: cur.spec.name.replace(/^(?!My )/, 'My ') }].slice(-60);
    void app.updateSettings({ customDesigns: list });
    app.toast('ok', 'Saved to My designs', 'Find it in the Design panel under “My designs”, on any weapon.');
  };
  return (
    <div className="flex h-full flex-col" data-testid="design-panel">
      <PanelTitle title="Design" hint="Click a design to put it on the weapon. Click another to swap; Ctrl+Z undoes." />
      <div className="space-y-2 border-b border-line p-3">
        <div className="flex gap-1.5">
          <Button variant="primary" icon="dice" className="flex-1" disabled={!!c.busy} onClick={() => void surprise(s)} data-testid="surprise-me">Surprise me</Button>
          <Select value={c.level} onChange={(v) => c.set({ level: v })} options={LEVELS} title="How much Surprise me changes" />
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <Button icon="bulb" onClick={() => app.openDialog('designer')} data-testid="open-designer">Smart designer</Button>
          <Button icon="mix" onClick={() => app.openDialog('mixer')} data-testid="open-mixer">Mix two designs</Button>
        </div>
        {cur && (
          <div className="flex items-center gap-2 rounded-md bg-panel2 p-1.5">
            <DesignThumb spec={cur.spec} size={64} className="h-10 w-10 shrink-0 rounded" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12px] font-medium" data-testid="current-design">{cur.spec.name}</div>
              <div className="text-[10px] text-dim">On the weapon now · editable in Colours and Finish</div>
            </div>
            <Button small icon="heart" onClick={saveMine} title="Keep this design (colours, pattern, finish) to reuse on other weapons">Keep</Button>
          </div>
        )}
        {similar.length > 0 && (
          <div>
            <div className="mb-1 text-[11px] text-mute">Similar designs</div>
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {similar.map((p) => (
                <button key={p.id} title={p.name} onClick={() => void pickDesign(s, p.spec)} className="shrink-0 overflow-hidden rounded border border-line hover:border-line2">
                  <DesignThumb spec={p.spec} size={64} className="h-11 w-11" />
                </button>
              ))}
            </div>
          </div>
        )}
        {s.doc.kind === 'skin' && !cur && <Note>On a weapon skin the design covers the whole weapon; a shading layer keeps the original details. Use Parts to colour single parts.</Note>}
      </div>
      <DesignGallery onPick={(p) => void pickDesign(s, p.spec)} activeId={preset?.id ?? null} />
    </div>
  );
}

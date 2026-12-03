/** Weapon library: browse the weapons found in the game, pick a camo slot or texture, open recent work. */
import { useEffect, useMemo, useState } from 'react';
import type { WeaponCategory, WeaponEntry, WeaponSource } from '@shared/types';
import { CATEGORY_LABELS } from '@shared/types';
import { useApp } from '../state/app';
import { bufferToDataUrl, loadGameImage } from '../engine/images';
import { newBlankDocument, newCamoDocument, newSkinDocument } from '../engine/docs';
import { openDialog, openRecent } from '../engine/fileActions';
import { api, errorMessage } from '../lib/api';
import { Badge, Button, Empty, IconButton, Select, Toggle, cx } from '../ui/kit';
import { Icon } from '../ui/icons';

/** Thumbnail of a game image (cached; null while loading or when unavailable). */
export function GameThumb({ image, className, fallback = 'weapon', max = 160 }: { image: string | null; className?: string; fallback?: 'weapon' | 'palette' | 'image'; max?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setUrl(null);
    setFailed(false);
    if (!image) return setFailed(true);
    loadGameImage(image)
      .then((g) => live && (g ? setUrl(bufferToDataUrl(g.buffer, max)) : setFailed(true)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [image, max]);
  return (
    <div className={cx('flex items-center justify-center overflow-hidden', className)}>
      {url ? <img src={url} alt="" className="max-h-full max-w-full object-contain" draggable={false} /> : <Icon name={fallback} size={22} className={cx('text-dim', !failed && 'animate-pulse')} />}
    </div>
  );
}

const SOURCE_LABEL: Record<WeaponSource, string> = { mw2: 'MW2', iw4x: 'IW4x', mod: 'Mod', custom: 'Custom' };

export const CAMO_SIZES = [
  { value: '128', label: '128 × 128 (retail size)' },
  { value: '256', label: '256 × 256' },
  { value: '512', label: '512 × 512 (recommended)' },
  { value: '1024', label: '1024 × 1024' },
  { value: '2048', label: '2048 × 2048' },
];

/** The camo / texture choices for one weapon; used by the library drawer and the New dialog. */
export function WeaponStart({ weapon, onDone }: { weapon: WeaponEntry; onDone?: () => void }) {
  const app = useApp();
  const [slot, setSlot] = useState<string>(weapon.camoSlots[0]?.id ?? '');
  const [size, setSize] = useState('512');
  const [start, setStart] = useState<'original' | 'blank'>('original');
  const colorMaps = useMemo(() => {
    const out: { image: string; material: string; camo: boolean }[] = [];
    for (const m of weapon.materials)
      for (const t of m.textures)
        if (t.semantic === 'colorMap' && !out.some((o) => o.image === t.image)) out.push({ image: t.image, material: m.name, camo: m.camoCapable });
    out.sort((a, b) => Number(b.image === weapon.primaryColorMap) - Number(a.image === weapon.primaryColorMap) || Number(b.camo) - Number(a.camo));
    return out;
  }, [weapon]);
  const [image, setImage] = useState(colorMaps[0]?.image ?? '');
  const [spec, setSpec] = useState(true);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      onDone?.();
    } catch (err) {
      app.toast('err', 'Could not create the document', errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const users = (img: string) => app.index?.imageUsers[img]?.length ?? 0;
  const slotEntry = weapon.camoSlots.find((s) => s.id === slot);
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="flex items-center gap-2 font-semibold"><Icon name="palette" className="text-accent" />Camo pattern</div>
        <div className="text-[11px] text-mute">Replaces a camo slot's tile. The game repeats it across every camo-capable part of the weapon.</div>
        {weapon.camoSlots.length === 0 ? (
          <div className="text-[12px] text-warn">This weapon has no camo models in the game data, so camo slots do not apply. Use a weapon texture instead.</div>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-1.5">
              {weapon.camoSlots.map((c) => (
                <button key={c.id} onClick={() => setSlot(c.id)} title={`${c.name} · ${c.detailImage}`} data-testid={`slot-${c.id}`}
                  className={cx('overflow-hidden rounded border text-left', slot === c.id ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-line2')}>
                  <GameThumb image={`weapon_camo_menu_${c.id}`} className="h-9 bg-panel3" fallback="palette" max={96} />
                  <div className="truncate px-1 py-0.5 text-[10px]">{c.name}</div>
                </button>
              ))}
            </div>
            {slotEntry && (
              <div className="text-[11px] text-dim">
                {slotEntry.detailImage} · tiles ×{slotEntry.detailScale[0].toFixed(2)} on this weapon · shared by {users(slotEntry.detailImage)} weapons
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Select label="Size" value={size} onChange={setSize} options={CAMO_SIZES} />
              <Select label="Start from" value={start} onChange={setStart} options={[{ value: 'original', label: 'The original camo' }, { value: 'blank', label: 'A blank tile' }]} />
            </div>
            <Button variant="primary" icon="palette" disabled={busy || !slot} data-testid="new-camo"
              onClick={() => void run(() => newCamoDocument({ weapon, slot, size: +size, start }))}>Design the {slotEntry?.name ?? ''} camo</Button>
          </>
        )}
      </div>
      <div className="space-y-2 border-t border-line pt-3">
        <div className="flex items-center gap-2 font-semibold"><Icon name="image" className="text-accent" />Weapon texture (skin)</div>
        <div className="text-[11px] text-mute">Edits one of this weapon's own colour maps: paint, logos, wear. Its alpha (the camo mask) decides where camo shows.</div>
        {colorMaps.length === 0 ? (
          <div className="text-[12px] text-warn">No colour maps were found for this weapon's model.</div>
        ) : (
          <>
            <Select label="Texture" value={image} onChange={setImage} options={colorMaps.map((c) => ({ value: c.image, label: `${c.image}${c.camo ? ' · camo' : ''}${users(c.image) > 1 ? ` · ${users(c.image)} weapons` : ''}` }))} />
            <Toggle label="Include specular / gloss maps" checked={spec} onChange={setSpec} />
            <Button icon="brush" disabled={busy || !image} data-testid="new-skin" onClick={() => void run(() => newSkinDocument({ weapon, image, includeSpec: spec }))}>Edit this texture</Button>
          </>
        )}
      </div>
    </div>
  );
}

function WeaponCard({ w, selected, onClick }: { w: WeaponEntry; selected: boolean; onClick: () => void }) {
  const fav = useApp((a) => a.settings.favorites.includes(w.id));
  const toggleFavorite = useApp((a) => a.toggleFavorite);
  return (
    <div role="button" tabIndex={0} onClick={onClick} onKeyDown={(e) => e.key === 'Enter' && onClick()} data-testid={`weapon-${w.id}`}
      className={cx('group relative flex cursor-pointer flex-col overflow-hidden rounded-lg border bg-panel2 transition-colors focus-ring', selected ? 'border-accent' : 'border-line hover:border-line2')}>
      <GameThumb image={w.thumbnailImage} className="h-24 bg-gradient-to-b from-panel3 to-panel2 p-2" />
      <div className="flex items-center gap-1 px-2 py-1.5">
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{w.displayName}</div>
          <div className="truncate text-[10px] text-dim">{w.weaponFile} · {w.camoSlots.length} camos</div>
        </div>
        {w.source !== 'mw2' && <Badge tone={w.source === 'mod' ? 'warn' : 'accent'}>{SOURCE_LABEL[w.source]}</Badge>}
      </div>
      <button className={cx('absolute right-1 top-1 rounded p-1', fav ? 'text-accent' : 'text-dim opacity-0 group-hover:opacity-100 hover:text-fg')} title={fav ? 'Remove from favourites' : 'Add to favourites'}
        onClick={(e) => { e.stopPropagation(); toggleFavorite(w.id); }}>
        <Icon name="star" size={14} fill={fav ? 'currentColor' : 'none'} />
      </button>
    </div>
  );
}

export function HomeScreen() {
  const app = useApp();
  const index = app.index;
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState<WeaponCategory | 'all' | 'favorites' | 'recent'>('all');
  const [source, setSource] = useState<WeaponSource | 'all'>('all');
  const [selected, setSelected] = useState<string | null>(null);
  const [stale, setStale] = useState(false);

  useEffect(() => {
    if (index) void api.game.indexStale().then(setStale).catch(() => undefined);
  }, [index]);

  const weapons = index?.weapons ?? [];
  const cats = useMemo(() => {
    const m = new Map<WeaponCategory, number>();
    for (const w of weapons) m.set(w.category, (m.get(w.category) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => Object.keys(CATEGORY_LABELS).indexOf(a[0]) - Object.keys(CATEGORY_LABELS).indexOf(b[0]));
  }, [weapons]);
  const sources = useMemo(() => [...new Set(weapons.map((w) => w.source))], [weapons]);
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = weapons.filter((w) => (source === 'all' || w.source === source) && (!q || w.displayName.toLowerCase().includes(q) || w.id.includes(q) || w.weaponFile.includes(q)));
    if (cat === 'favorites') list = list.filter((w) => app.settings.favorites.includes(w.id));
    else if (cat === 'recent') list = app.settings.recentWeapons.map((id) => list.find((w) => w.id === id)).filter((w): w is WeaponEntry => !!w);
    else if (cat !== 'all') list = list.filter((w) => w.category === cat);
    return list;
  }, [weapons, query, cat, source, app.settings.favorites, app.settings.recentWeapons]);
  const sel = weapons.find((w) => w.id === selected) ?? null;
  const recents = app.settings.recentProjects.slice(0, 8);

  return (
    <div className="flex h-full flex-col bg-bg" data-testid="home">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-panel px-4">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-accent text-black"><Icon name="palette" size={16} /></span>
        <div className="font-semibold">IW4X Camo Studio</div>
        <span className="text-[11px] text-dim">{app.appVersion}</span>
        <div className="flex-1" />
        <Button icon="open" onClick={() => void openDialog()}>Open…</Button>
        <Button icon="plus" onClick={() => app.openDialog('newdoc')}>New…</Button>
        <Button icon="wizard" onClick={() => app.openDialog('wizard')}>Guided camo</Button>
        <IconButton icon="install" title="Installed camos" onClick={() => app.openDialog('manager')} />
        <IconButton icon="gear" title="Settings" onClick={() => app.openDialog('settings')} />
        <IconButton icon="command" title="Command palette (Ctrl+K)" onClick={() => app.setPaletteOpen(true)} />
      </header>
      <div className="flex min-h-0 flex-1">
        <nav className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line bg-panel p-2">
          {([['all', 'All weapons', weapons.length], ['favorites', 'Favourites', app.settings.favorites.length], ['recent', 'Recent', app.settings.recentWeapons.length]] as const).map(([id, label, n]) => (
            <button key={id} onClick={() => setCat(id)} className={cx('flex items-center rounded px-2 py-1.5 text-left', cat === id ? 'bg-accent/15 text-fg' : 'text-mute hover:bg-panel3 hover:text-fg')}>
              <span className="flex-1">{label}</span><span className="text-[11px] text-dim">{n}</span>
            </button>
          ))}
          <div className="mt-3 px-2 pb-1 text-[10px] uppercase tracking-wide text-dim">Categories</div>
          {cats.map(([c, n]) => (
            <button key={c} onClick={() => setCat(c)} className={cx('flex items-center rounded px-2 py-1.5 text-left', cat === c ? 'bg-accent/15 text-fg' : 'text-mute hover:bg-panel3 hover:text-fg')}>
              <span className="flex-1">{CATEGORY_LABELS[c]}</span><span className="text-[11px] text-dim">{n}</span>
            </button>
          ))}
          {recents.length > 0 && (
            <>
              <div className="mt-4 px-2 pb-1 text-[10px] uppercase tracking-wide text-dim">Recent projects</div>
              {recents.map((p) => (
                <button key={p} title={p} onClick={() => void openRecent(p)} className="truncate rounded px-2 py-1 text-left text-mute hover:bg-panel3 hover:text-fg">
                  <Icon name="save" size={12} className="mr-1 inline" />{p.split(/[\\/]/).pop()}
                </button>
              ))}
            </>
          )}
        </nav>
        <main className="flex min-w-0 flex-1 flex-col">
          {!index && (
            <div className="m-4 flex items-start gap-3 rounded-lg border border-accent/40 bg-accent/10 p-4" data-testid="no-game-banner">
              <Icon name="info" className="mt-0.5 shrink-0 text-accent" />
              <div className="flex-1 space-y-1">
                <div className="font-semibold">No weapon database yet</div>
                <div className="text-[12px] text-mute">Connect your MW2 / IW4x installation to see real weapons, their models and camo slots. Until then you can design camos on a generic preview model and export them.</div>
              </div>
              <div className="flex shrink-0 flex-col gap-1">
                <Button variant="primary" onClick={() => app.setScreen('setup')}>Set up game</Button>
                <Button onClick={() => void newCamoDocument({ weapon: null, slot: null, size: 512, start: 'blank' })} data-testid="generic-camo">Camo on a generic model</Button>
                <Button variant="ghost" onClick={() => newBlankDocument('skin', 1024, 1024, 'Untitled texture')}>Blank 1024² texture</Button>
              </div>
            </div>
          )}
          {index && stale && (
            <div className="mx-4 mt-3 flex items-center gap-2 rounded border border-warn/40 bg-warn/10 px-3 py-2 text-[12px]">
              <Icon name="warn" className="text-warn" />
              <span className="flex-1">The game files changed since the weapon database was built.</span>
              <Button small onClick={() => app.setScreen('setup')}>Rebuild</Button>
            </div>
          )}
          {index && (
            <div className="flex items-center gap-2 px-4 pt-3">
              <div className="relative max-w-sm flex-1">
                <Icon name="search" size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-dim" />
                <input className="w-full !pl-7" placeholder="Search weapons…" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="weapon-search" autoFocus />
              </div>
              {sources.length > 1 && (
                <Select value={source} onChange={setSource} options={[{ value: 'all', label: 'All sources' }, ...sources.map((s) => ({ value: s, label: SOURCE_LABEL[s] }))]} />
              )}
              <span className="text-[11px] text-dim">{shown.length} of {weapons.length}</span>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {index && shown.length === 0 && <Empty icon="search" title="No weapons match">Try another category or search term.</Empty>}
            <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
              {shown.map((w) => <WeaponCard key={w.id} w={w} selected={w.id === selected} onClick={() => setSelected(w.id === selected ? null : w.id)} />)}
            </div>
          </div>
        </main>
        {sel && (
          <aside className="anim-in flex w-[360px] shrink-0 flex-col border-l border-line bg-panel" data-testid="weapon-drawer">
            <div className="flex items-center gap-2 border-b border-line p-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-semibold">{sel.displayName}</div>
                <div className="truncate text-[11px] text-dim">{CATEGORY_LABELS[sel.category]} · {sel.weaponFile} · {sel.zone}</div>
              </div>
              <IconButton icon="close" title="Close" onClick={() => setSelected(null)} />
            </div>
            <GameThumb image={sel.thumbnailImage} className="h-36 border-b border-line bg-panel2 p-3" max={256} />
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <WeaponStart key={sel.id} weapon={sel} />
              <details className="mt-4 text-[11px] text-mute">
                <summary className="cursor-pointer">Technical details</summary>
                <div className="mt-1 space-y-0.5 font-mono">
                  <div>view model: {sel.viewModel}</div>
                  {sel.worldModel && <div>world model: {sel.worldModel}</div>}
                  <div>materials: {sel.materials.map((m) => m.name).join(', ') || '—'}</div>
                  {sel.attachments.length > 0 && <div>attachments: {sel.attachments.join(', ')}</div>}
                </div>
              </details>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

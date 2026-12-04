/** New document, guided camo wizard and templates. */
import { useEffect, useMemo, useState } from 'react';
import type { WeaponEntry } from '@shared/types';
import { newId } from '@shared/document/model';
import { loadProject } from '@shared/document/project';
import { patternToLayers, type GenerateRequest } from '@shared/generate/generator';
import { STYLES, STYLE_MAP } from '@shared/generate/styles';
import { api, errorMessage } from '../lib/api';
import { useApp, useDocs } from '../state/app';
import type { DocSession } from '../engine/session';
import { compute } from '../engine/compute';
import { newBlankDocument, newCamoDocument, openSession } from '../engine/docs';
import { projectBytes } from '../engine/exporter';
import { CAMO_SIZES, GameThumb, WeaponStart } from '../screens/HomeScreen';
import { StyleThumb } from '../panels/GeneratorPanel';
import { Button, Empty, IconButton, Modal, Progress, Select, Tabs, cx } from '../ui/kit';
import { Icon } from '../ui/icons';

function WeaponPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const index = useApp((a) => a.index);
  const favorites = useApp((a) => a.settings.favorites);
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (index?.weapons ?? []).filter((w) => !t || w.displayName.toLowerCase().includes(t) || w.id.includes(t)).sort((a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id)));
  }, [index, q, favorites]);
  return (
    <div className="space-y-2">
      <input className="w-full" placeholder="Search weapons…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <div className="grid max-h-72 grid-cols-3 gap-1.5 overflow-y-auto pr-1">
        {list.map((w) => (
          <button key={w.id} onClick={() => onChange(w.id)} className={cx('overflow-hidden rounded border text-left', value === w.id ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-line2')}>
            <GameThumb image={w.thumbnailImage} className="h-14 bg-panel3 p-1" max={128} />
            <div className="truncate px-1.5 py-1 text-[11px]">{w.displayName}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Generates a pattern into a document as editable layers. */
export async function generateInto(s: DocSession, style: string, palette?: string[], seed = Math.floor(Math.random() * 1e6), scale?: number): Promise<void> {
  const st = STYLE_MAP.get(style);
  if (!st) throw new Error(`Unknown style ${style}`);
  const req: GenerateRequest = { style, seed, params: {}, palette: palette ?? st.palette, scale: scale ?? (s.doc.kind === 'camo' ? 3 : 6), space: 'tile', width: s.doc.width, height: s.doc.height, supersample: 2 };
  const r = await compute.generate(req);
  const layers = patternToLayers(r, req);
  layers.buffers.forEach((b, id) => s.store.set(id, b));
  s.insertLayers([layers.group], `Generate ${st.label}`, s.channel, { underPaint: true });
}

export function NewDocDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [tab, setTab] = useState<'weapon' | 'generic'>(app.index ? 'weapon' : 'generic');
  const [weaponId, setWeaponId] = useState(app.settings.recentWeapons[0] ?? app.index?.weapons[0]?.id ?? '');
  const weapon = app.index?.weapons.find((w) => w.id === weaponId) ?? null;
  const [kind, setKind] = useState<'camo' | 'skin'>('camo');
  const [size, setSize] = useState('512');
  const [w, setW] = useState('1024');
  const [h, setH] = useState('1024');
  const [busy, setBusy] = useState(false);
  const createGeneric = async () => {
    setBusy(true);
    try {
      if (kind === 'camo') await newCamoDocument({ weapon: null, slot: null, size: +size, start: 'blank' });
      else newBlankDocument('skin', +w, +h, 'Untitled texture');
      onClose();
    } catch (e) {
      app.toast('err', 'Could not create', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="New" icon="plus" onClose={onClose} width={720} testId="newdoc-dialog"
      footer={<><Button variant="ghost" icon="wizard" onClick={() => app.openDialog('wizard')}>Guided camo…</Button><Button variant="ghost" icon="book" onClick={() => app.openDialog('templates')}>From template…</Button><span className="flex-1" /><Button variant="ghost" onClick={onClose}>Cancel</Button>{tab === 'generic' && <Button variant="primary" disabled={busy} onClick={() => void createGeneric()} data-testid="create-generic">Create</Button>}</>}>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'weapon', label: 'For a weapon', icon: 'weapon' }, { id: 'generic', label: 'Generic / blank', icon: 'image' }]} className="-mx-4 -mt-4 mb-4 px-2" />
      {tab === 'weapon' && (!app.index ? <Empty icon="weapon" title="No weapon database">Set up your game folder to work on real weapons, or use Generic / blank.</Empty> : (
        <div className="grid grid-cols-2 gap-4">
          <WeaponPicker value={weaponId} onChange={setWeaponId} />
          <div>{weapon ? <WeaponStart key={weapon.id} weapon={weapon} onDone={onClose} /> : <Empty icon="weapon" title="Pick a weapon" />}</div>
        </div>
      ))}
      {tab === 'generic' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {(['camo', 'skin'] as const).map((k) => (
              <button key={k} onClick={() => setKind(k)} className={cx('rounded-md border p-3 text-left', kind === k ? 'border-accent bg-accent/10' : 'border-line hover:border-line2')}>
                <div className="font-semibold">{k === 'camo' ? 'Camo tile' : 'Texture'}</div>
                <div className="text-[11px] text-mute">{k === 'camo' ? 'A seamless square tile, previewed repeating on a generic rifle. Export it for any camo slot.' : 'A free-size texture (e.g. for a custom model or an image you import later).'}</div>
              </button>
            ))}
          </div>
          {kind === 'camo' ? <Select label="Tile size" value={size} onChange={setSize} options={CAMO_SIZES} /> : (
            <div className="flex gap-2">
              <Select label="Width" value={w} onChange={setW} options={['256', '512', '1024', '2048', '4096'].map((v) => ({ value: v, label: v }))} />
              <Select label="Height" value={h} onChange={setH} options={['256', '512', '1024', '2048', '4096'].map((v) => ({ value: v, label: v }))} />
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

const WIZARD_PALETTES: { name: string; colors: string[] }[] = [
  { name: 'Style default', colors: [] },
  { name: 'Forest', colors: ['#2f3a24', '#4b5a32', '#6f6a45', '#1d211a'] },
  { name: 'Desert', colors: ['#c2a878', '#a38a5d', '#7d6a48', '#e0cfa6'] },
  { name: 'Arctic', colors: ['#e8ecef', '#b9c1c8', '#7d868f', '#4a5058'] },
  { name: 'Night', colors: ['#14161b', '#262a33', '#3b4150', '#0b0c0f'] },
  { name: 'Blaze', colors: ['#1a1c20', '#ff7a1a', '#c2410c', '#fbbf24'] },
  { name: 'Toxic', colors: ['#0f1a0f', '#39ff14', '#1f7a1f', '#c6ff4d'] },
  { name: 'Royal', colors: ['#1b1036', '#4c1d95', '#a78bfa', '#facc15'] },
  { name: 'Crimson', colors: ['#1a0b0b', '#7f1d1d', '#dc2626', '#f5f5f4'] },
];

/** Guided camo wizard: weapon → camo slot → style → colours → done, opening in Quick Create. */
export function WizardDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [step, setStep] = useState(0);
  const [weaponId, setWeaponId] = useState(app.settings.recentWeapons[0] ?? app.index?.weapons[0]?.id ?? '');
  const weapon: WeaponEntry | null = app.index?.weapons.find((w) => w.id === weaponId) ?? null;
  const [slot, setSlot] = useState('');
  const [style, setStyle] = useState('woodland');
  const [palette, setPalette] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => setSlot(weapon?.camoSlots[0]?.id ?? ''), [weapon]);
  const steps = app.index ? ['Weapon', 'Camo slot', 'Pattern', 'Colours'] : ['Pattern', 'Colours'];
  const name = steps[step];
  const finish = async () => {
    setBusy(true);
    try {
      const s = await newCamoDocument({ weapon: app.index ? weapon : null, slot: app.index ? slot || null : null, size: 512, start: 'blank' });
      const pal = WIZARD_PALETTES[palette].colors;
      await generateInto(s, style, pal.length ? pal : undefined);
      app.setWorkspace('quick');
      onClose();
    } catch (e) {
      app.toast('err', 'Could not create the camo', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const canNext = name === 'Weapon' ? !!weapon : name === 'Camo slot' ? !!slot : true;
  return (
    <Modal title="Guided camo" icon="wizard" onClose={onClose} width={680} testId="wizard-dialog"
      footer={<>
        <span className="mr-auto text-[11px] text-dim">Step {step + 1} of {steps.length}: {name}</span>
        <Button variant="ghost" disabled={step === 0 || busy} onClick={() => setStep(step - 1)}>Back</Button>
        {step < steps.length - 1 ? <Button variant="primary" disabled={!canNext} onClick={() => setStep(step + 1)}>Next</Button> : <Button variant="primary" disabled={busy} onClick={() => void finish()} data-testid="wizard-finish">{busy ? 'Creating…' : 'Create my camo'}</Button>}
      </>}>
      {name === 'Weapon' && (
        <div className="space-y-2">
          <div className="text-mute">Which weapon do you want to see the camo on?</div>
          <WeaponPicker value={weaponId} onChange={setWeaponId} />
        </div>
      )}
      {name === 'Camo slot' && weapon && (
        <div className="space-y-2">
          <div className="text-mute">Your camo replaces one of the game's camos. Pick the one you want to replace — every weapon using it will show yours.</div>
          {weapon.camoSlots.length === 0 && <div className="text-warn">This weapon has no camo slots. Pick another weapon.</div>}
          <div className="grid grid-cols-4 gap-2">
            {weapon.camoSlots.map((c) => (
              <button key={c.id} onClick={() => setSlot(c.id)} className={cx('overflow-hidden rounded border', slot === c.id ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-line2')}>
                <GameThumb image={`weapon_camo_menu_${c.id}`} className="h-12 bg-panel3" fallback="palette" />
                <div className="px-1 py-1 text-[11px]">{c.name}</div>
              </button>
            ))}
          </div>
        </div>
      )}
      {name === 'Pattern' && (
        <div className="space-y-2">
          <div className="text-mute">Pick a starting pattern. You can change everything afterwards.</div>
          <div className="grid max-h-80 grid-cols-5 gap-2 overflow-y-auto pr-1">
            {STYLES.map((st) => (
              <button key={st.id} onClick={() => setStyle(st.id)} title={st.description} className={cx('overflow-hidden rounded border text-left', style === st.id ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-line2')}>
                <div className="h-16"><StyleThumb id={st.id} /></div>
                <div className="truncate px-1.5 py-1 text-[11px]">{st.label}</div>
              </button>
            ))}
          </div>
        </div>
      )}
      {name === 'Colours' && (
        <div className="space-y-2">
          <div className="text-mute">Choose colours for the {STYLE_MAP.get(style)?.label} pattern.</div>
          <div className="grid grid-cols-3 gap-2">
            {WIZARD_PALETTES.map((p, i) => {
              const cols = p.colors.length ? p.colors : STYLE_MAP.get(style)?.palette ?? [];
              return (
                <button key={p.name} onClick={() => setPalette(i)} className={cx('rounded border p-2 text-left', palette === i ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-line2')}>
                  <div className="mb-1 flex h-6 overflow-hidden rounded">{cols.map((c, j) => <span key={j} className="flex-1" style={{ background: c }} />)}</div>
                  <div className="text-[11px]">{p.name}</div>
                </button>
              );
            })}
          </div>
          <div className="flex gap-1.5 text-[11px] text-dim"><Icon name="info" size={12} className="mt-0.5" />The camo opens in the Beginner workspace with paint, logo, preview and install steps.</div>
        </div>
      )}
    </Modal>
  );
}

const BUILTIN_TEMPLATES: { name: string; style: string; palette?: string[]; scale?: number; note: string }[] = [
  { name: 'Classic woodland', style: 'woodland', note: 'Four-colour woodland in earth tones.' },
  { name: 'Arctic digital', style: 'digital', palette: ['#e8ecef', '#b9c1c8', '#7d868f', '#4a5058'], note: 'Pixel camo in snow greys.' },
  { name: 'Orange tiger', style: 'tiger', palette: ['#1a1c20', '#ff7a1a', '#c2410c', '#0b0c0f'], note: 'Black and orange tiger stripes.' },
  { name: 'Carbon fibre', style: 'carbon', note: 'Woven twill for a modern, clean finish.' },
  { name: 'Damascus', style: 'damascus', note: 'Folded steel pattern.' },
  { name: 'Red hex', style: 'hex', palette: ['#1a0b0b', '#7f1d1d', '#dc2626', '#2a2a2a'], note: 'Honeycomb cells in reds.' },
  { name: 'Galaxy', style: 'nebula', note: 'Nebula clouds and stars.' },
  { name: 'Topographic map', style: 'topo', note: 'Contour lines.' },
];

export function TemplatesDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const active = useDocs((d) => d.active());
  const [list, setList] = useState<{ name: string; path: string; size: number }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState('512');
  const load = () => void api.library.list('templates').then(setList).catch(() => setList([]));
  useEffect(load, []);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      onClose();
    } catch (e) {
      app.toast('err', 'Template failed', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const useBuiltin = (t: (typeof BUILTIN_TEMPLATES)[number]) => run(async () => {
    const s = await newCamoDocument({ weapon: null, slot: null, size: +size, start: 'blank', name: t.name });
    await generateInto(s, t.style, t.palette, 1234, t.scale);
  });
  const useUser = (name: string) => run(async () => {
    const p = loadProject(await api.library.read('templates', name));
    p.doc.id = newId('d');
    p.doc.meta.createdAt = p.doc.meta.modifiedAt = new Date().toISOString();
    const s = openSession(p.doc, p.buffers, { notes: p.warnings });
    s.dirty = true;
  });
  const saveCurrent = async () => {
    if (!active) return;
    const name = await app.askText('Save as template', 'Template name', active.doc.name, 'Save');
    if (!name) return;
    setBusy(true);
    try {
      await api.library.add('templates', `${name.replace(/[^A-Za-z0-9 _-]+/g, '').trim() || 'template'}.iw4camo`, await projectBytes(active, app.appVersion));
      load();
      app.toast('ok', 'Saved as template', name);
    } catch (e) {
      app.toast('err', 'Could not save template', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (name: string) => {
    if (!(await useApp.getState().askConfirm('Delete template?', `“${name}” is removed from your templates.`, 'Delete', true))) return;
    await api.library.remove('templates', name);
    load();
  };
  return (
    <Modal title="Templates" icon="book" onClose={onClose} width={680} testId="templates-dialog"
      footer={<><Button icon="save" disabled={!active || busy} onClick={() => void saveCurrent()}>Save current document as template</Button><span className="flex-1" /><Button variant="ghost" onClick={onClose}>Close</Button></>}>
      <div className="space-y-4">
        <div>
          <div className="mb-2 flex items-center gap-2">
            <div className="flex-1 font-semibold">Starting points</div>
            <Select value={size} onChange={setSize} options={CAMO_SIZES} />
          </div>
          <div className="grid grid-cols-4 gap-2">
            {BUILTIN_TEMPLATES.map((t) => (
              <button key={t.name} disabled={busy} onClick={() => void useBuiltin(t)} title={t.note} className="overflow-hidden rounded border border-line text-left hover:border-accent disabled:opacity-50">
                <div className="h-16"><StyleThumb id={t.style} /></div>
                <div className="truncate px-1.5 py-1 text-[11px]">{t.name}</div>
              </button>
            ))}
          </div>
          <div className="mt-1 text-[11px] text-dim">Each opens as a camo tile with the pattern as editable layers (thumbnails show the style's default colours).</div>
        </div>
        <div>
          <div className="mb-2 font-semibold">My templates</div>
          {!list ? <Progress value={-1} /> : list.length === 0 ? <div className="text-[12px] text-mute">None yet. Save any document as a template to reuse its layers, decals and settings.</div> : (
            <div className="space-y-1">
              {list.map((t) => (
                <div key={t.name} className="flex items-center gap-2 rounded border border-line px-2 py-1.5">
                  <Icon name="book" className="text-dim" />
                  <span className="flex-1 truncate">{t.name.replace(/\.iw4camo$/, '')}</span>
                  <span className="text-[11px] text-dim">{(t.size / 1024).toFixed(0)} KB</span>
                  <Button small disabled={busy} onClick={() => void useUser(t.name)}>Use</Button>
                  <IconButton icon="trash" title="Delete template" onClick={() => void remove(t.name)} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

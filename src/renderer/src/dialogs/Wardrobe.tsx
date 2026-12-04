/**
 * Wardrobe: what is installed in the game right now, plus named profiles (sets of installed camos
 * you can switch between). Team brand kits: colours, logo, font and member names, applied to one
 * weapon, several weapons, or as a personal version per team member.
 */
import { useCallback, useEffect, useState } from 'react';
import type { BrandKit, InstallStatus, WardrobeProfile, WeaponEntry } from '@shared/types';
import { loadPack, loadProject, savePack } from '@shared/document/project';
import { newId, walkLayers } from '@shared/document/model';
import { isHexColor } from '@shared/design/color';
import { api, errorMessage } from '../lib/api';
import { useApp, useDocs } from '../state/app';
import type { DocSession } from '../engine/session';
import { openSession } from '../engine/docs';
import { decodeImage } from '../engine/images';
import { projectBytes } from '../engine/exporter';
import { findDesign } from '../engine/design';
import * as ops from '../engine/layerOps';
import { recolorDesign } from '@shared/design/designer';
import { DESIGN_MAP } from '@shared/design/presets';
import { Badge, Button, ColorInput, Empty, Modal, Progress, Select, cx } from '../ui/kit';
import { Icon } from '../ui/icons';
import { targetLabel } from './ExportInstall';
import { applyPaletteToDesign } from '../creative/ColorsPanel';
import { placeGraphic } from '../creative/GraphicsPanel';
import { TEXT_STYLES, addStyledText } from '../creative/TextPanel';
import { startCreation } from '../creative/actions';
import { limitSize, trimTransparent } from '@shared/design/imageTools';

const safe = (s: string) => s.replace(/[^A-Za-z0-9 _-]+/g, '').trim().slice(0, 60) || 'profile';

export function WardrobeDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [list, setList] = useState<InstallStatus[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const profiles = app.settings.wardrobeProfiles;
  const load = useCallback(() => {
    if (!app.settings.gameDir) return setList([]);
    void api.install.status().then(setList).catch((e) => app.toast('err', 'Could not read the installed camos', errorMessage(e)));
  }, [app]);
  useEffect(load, [load]);
  const active = list ?? [];

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      app.toast('err', `${label} failed`, errorMessage(e));
    } finally {
      setBusy(null);
      load();
    }
  };

  const saveProfile = () => run('Saving profile', async () => {
    const name = await app.askText('Save as profile', 'Profile name (e.g. “Clan night”, “Sniper only”)', `Profile ${profiles.length + 1}`, 'Save');
    if (!name) return;
    const images = new Map<string, Uint8Array>();
    for (const st of active) for (const f of await api.install.snapshot(st.record.id)) images.set(f.path.replace(/^images\//, ''), f.bytes);
    if (!images.size) throw new Error('Nothing installed by the app is intact, so there is nothing to save.');
    const bytes = savePack({ name, author: app.settings.gamertag || '', description: `Wardrobe profile with ${images.size} images`, app: `IW4X Camo Studio ${app.appVersion}`, items: [], images: [...images].map(([n, b]) => ({ name: n, bytes: b })) });
    const file = `${safe(name)}.iw4camopack`;
    await api.library.add('profiles', file, bytes);
    const next: WardrobeProfile[] = [...profiles.filter((p) => p.name !== name), { name, pack: file, createdAt: new Date().toISOString() }];
    await app.updateSettings({ wardrobeProfiles: next });
    app.toast('ok', `Profile “${name}” saved`, `${images.size} image${images.size === 1 ? '' : 's'}`);
  });

  const wear = async (p: WardrobeProfile) => {
    if (!(await app.askConfirm(`Switch to “${p.name}”?`, "Camos installed by the app now are removed first (their backups are restored), then the profile's camos are installed.", 'Switch'))) return;
    await wearNow(p);
  };
  const wearNow = (p: WardrobeProfile) => run(`Switching to ${p.name}`, async () => {
    const pack = loadPack(await api.library.read('profiles', p.pack));
    if (!pack.images.length) throw new Error('This profile has no images.');
    for (const st of active) await api.install.uninstall(st.record.id);
    const r = await api.install.install({ label: `Profile: ${p.name}`, projectName: p.name, target: app.settings.defaultInstallTarget, files: pack.images.map((i) => ({ path: `images/${i.name}`, bytes: i.bytes })) });
    app.toast(r.verified ? 'ok' : 'warn', r.verified ? `Wearing “${p.name}”` : `“${p.name}” installed with warnings`, r.messages.join(' '));
  });

  const remove = (p: WardrobeProfile) => run('Removing profile', async () => {
    await api.library.remove('profiles', p.pack).catch(() => undefined);
    await app.updateSettings({ wardrobeProfiles: profiles.filter((x) => x.name !== p.name) });
  });

  const uninstall = async (st: InstallStatus) => {
    if (!(await app.askConfirm(`Remove “${st.record.label}” from the game?`, 'Files it replaced are restored from the backup.', 'Remove', true))) return;
    await uninstallNow(st);
  };
  const uninstallNow = (st: InstallStatus) => run('Removing from the game', async () => {
    const notes = await api.install.uninstall(st.record.id);
    app.toast('ok', 'Removed from the game', notes.join(' · ') || undefined);
  });

  return (
    <Modal title="Wardrobe" icon="wardrobe" onClose={onClose} width={760} testId="wardrobe-dialog"
      footer={<><Button variant="ghost" icon="folder" disabled={!app.settings.gameDir} onClick={() => void api.game.openFolder('userraw')}>Open userraw</Button><span className="flex-1" /><Button onClick={onClose}>Close</Button></>}>
      {!app.settings.gameDir ? <Empty icon="install" title="No game folder set">Set up the game folder to install camos and use profiles.</Empty> : !list ? <Progress value={-1} label="Checking installed files…" /> : (
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-[12px] font-semibold">In the game now <Badge>{active.length}</Badge></div>
            {active.length === 0 && <div className="rounded border border-line p-3 text-[12px] text-mute">Nothing from the app is installed. Use “Put it in the game” in the editor.</div>}
            {active.map((st) => {
              const bad = st.files.filter((f) => f.state !== 'ok').length;
              return (
                <div key={st.record.id} className="rounded-md border border-line bg-panel2 p-2" data-testid="wardrobe-item">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{st.record.label}</span>
                    {bad ? <Badge tone="warn">{bad} changed</Badge> : <Badge tone="ok">intact</Badge>}
                    <Button small variant="danger" icon="trash" disabled={!!busy} onClick={() => void uninstall(st)}>Remove</Button>
                  </div>
                  <div className="text-[10px] text-dim">{targetLabel(st.record.target)} · {new Date(st.record.installedAt).toLocaleString()} · {st.files.map((f) => f.path.replace(/^images\//, '')).join(', ')}</div>
                </div>
              );
            })}
          </div>
          <div className="space-y-2">
            <div className="text-[12px] font-semibold">Profiles</div>
            <div className="text-[11px] text-mute">A profile remembers a set of installed camos so you can switch looks in one click, e.g. one for clan matches and one for fun.</div>
            <Button icon="save" disabled={!!busy || !active.length} onClick={() => void saveProfile()} data-testid="wardrobe-save-profile">Save what is installed as a profile</Button>
            {profiles.map((p) => (
              <div key={p.name} className="flex items-center gap-2 rounded-md border border-line p-2">
                <Icon name="wardrobe" size={14} className="text-accent" />
                <span className="min-w-0 flex-1"><span className="block truncate text-[12px]">{p.name}</span><span className="text-[10px] text-dim">{new Date(p.createdAt).toLocaleDateString()}</span></span>
                <Button small variant="primary" disabled={!!busy} onClick={() => void wear(p)}>Wear</Button>
                <Button small variant="ghost" icon="trash" disabled={!!busy} onClick={() => void remove(p)} title="Delete profile (installed files are not touched)" />
              </div>
            ))}
            {busy && <Progress value={-1} label={`${busy}…`} />}
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- brand kits

const EMPTY_KIT: BrandKit = { name: 'My team', colors: ['#111214', '#ff7a1a', '#f2f2f2'], tagline: '', members: [] };

async function logoBuffer(kit: BrandKit) {
  if (!kit.logoDataUrl) return null;
  const bytes = Uint8Array.from(atob(kit.logoDataUrl.split(',')[1] ?? ''), (c) => c.charCodeAt(0));
  return (await decodeImage(bytes, 'logo.png')).buffer;
}

/** Puts a kit on a document: design colours, logo and the given text (tagline or member name). */
export async function applyKit(s: DocSession, kit: BrandKit, text: string | null): Promise<void> {
  if (findDesign(s)) await applyPaletteToDesign(s, kit.colors, `Brand kit: ${kit.name}`);
  const logo = await logoBuffer(kit);
  if (logo) placeGraphic(s, logo, `${kit.name} logo`, null, 0.35);
  if (text) addStyledText(s, TEXT_STYLES.find((t) => t.id === (kit.font ?? 'jersey')) ?? TEXT_STYLES[1], text, null);
}

function KitEditor({ kit, onSave, onCancel }: { kit: BrandKit; onSave: (k: BrandKit) => void; onCancel: () => void }) {
  const [k, setK] = useState<BrandKit>(kit);
  const [members, setMembers] = useState((kit.members ?? []).join('\n'));
  const uploadLogo = async () => {
    const f = (await api.files.open({ title: 'Team logo', filters: [{ name: 'Images', extensions: ['png', 'svg', 'webp', 'jpg', 'jpeg'] }] }))[0];
    if (!f) return;
    const img = limitSize(trimTransparent((await decodeImage(f.bytes, f.name)).buffer), 512);
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
    setK({ ...k, logoDataUrl: c.toDataURL('image/png') });
  };
  return (
    <div className="space-y-2 rounded-md border border-accent/40 p-3" data-testid="kit-editor">
      <label className="flex items-center gap-2"><span className="w-24 text-mute">Team name</span><input className="flex-1" value={k.name} onChange={(e) => setK({ ...k, name: e.target.value })} data-testid="kit-name" /></label>
      <div className="space-y-1">
        {k.colors.map((c, i) => (
          <div key={i} className="flex items-center gap-1">
            <div className="flex-1"><ColorInput label={`Colour ${i + 1}`} value={c} onChange={(v) => isHexColor(v) && setK({ ...k, colors: k.colors.map((x, j) => (j === i ? v : x)) })} /></div>
            {k.colors.length > 2 && <Button small variant="ghost" icon="minus" onClick={() => setK({ ...k, colors: k.colors.filter((_, j) => j !== i) })} title="Remove colour" />}
          </div>
        ))}
        {k.colors.length < 6 && <Button small icon="plus" onClick={() => setK({ ...k, colors: [...k.colors, '#888888'] })}>Add colour</Button>}
      </div>
      <div className="flex items-center gap-2">
        <span className="w-24 text-mute">Logo</span>
        {k.logoDataUrl ? <img src={k.logoDataUrl} alt="" className="checker h-12 w-12 rounded border border-line object-contain" /> : <span className="text-[11px] text-dim">none</span>}
        <Button small icon="import" onClick={() => void uploadLogo()}>Choose…</Button>
        {k.logoDataUrl && <Button small variant="ghost" onClick={() => setK({ ...k, logoDataUrl: undefined })}>Remove</Button>}
      </div>
      <Select label="Text style" value={k.font ?? 'jersey'} onChange={(v) => setK({ ...k, font: v })} options={TEXT_STYLES.map((t) => ({ value: t.id, label: t.label }))} />
      <label className="flex items-center gap-2"><span className="w-24 text-mute">Tag / motto</span><input className="flex-1" value={k.tagline ?? ''} maxLength={40} onChange={(e) => setK({ ...k, tagline: e.target.value })} placeholder="e.g. [CLAN]" /></label>
      <label className="flex items-start gap-2"><span className="w-24 pt-1 text-mute">Members</span><textarea className="h-20 flex-1" value={members} onChange={(e) => setMembers(e.target.value)} placeholder="One gamertag per line" data-testid="kit-members" /></label>
      <div className="flex gap-1.5">
        <Button variant="primary" onClick={() => onSave({ ...k, name: k.name.trim() || 'Team', members: members.split(/\n|,/).map((m) => m.trim()).filter(Boolean).slice(0, 64) })} data-testid="kit-save">Save kit</Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

export function BrandKitsDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const s = useDocs((d) => d.active());
  const kits = app.settings.brandingKits;
  const [editing, setEditing] = useState<{ i: number; kit: BrandKit } | null>(kits.length ? null : { i: -1, kit: EMPTY_KIT });
  const [sel, setSel] = useState(0);
  const [weapons, setWeapons] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const kit = kits[sel] ?? null;
  const thumbs = (app.index?.weapons ?? []).filter((w) => w.camoSlots.length || w.primaryColorMap);

  const save = (k: BrandKit) => {
    const next = editing && editing.i >= 0 ? kits.map((x, i) => (i === editing.i ? k : x)) : [...kits, k];
    void app.updateSettings({ brandingKits: next });
    setSel(editing && editing.i >= 0 ? editing.i : next.length - 1);
    setEditing(null);
  };
  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      app.toast('err', `${label} failed`, errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const applyHere = () => run('Applying kit', async () => {
    if (!s || !kit) return;
    await applyKit(s, kit, kit.tagline || null);
    onClose();
  });
  /** One skin per chosen weapon: the current design (or a default) in the team colours, logo and tag. */
  const applyToWeapons = () => run('Creating team weapons', async () => {
    if (!kit) return;
    const base = (s && findDesign(s)?.spec) ?? DESIGN_MAP.get('classic-woodland')!.spec;
    const spec = recolorDesign(base, kit.colors);
    const list = weapons.map((id) => app.weapon(id)).filter((w): w is WeaponEntry => !!w);
    for (const [i, w] of list.entries()) {
      setBusy(`Creating ${w.displayName} (${i + 1}/${list.length})`);
      const ns = await startCreation(w, w.primaryColorMap ? 'skin' : 'camo', null, spec);
      const logo = await logoBuffer(kit);
      if (logo) placeGraphic(ns, logo, `${kit.name} logo`, null, 0.3);
      if (kit.tagline) addStyledText(ns, TEXT_STYLES.find((t) => t.id === (kit.font ?? 'jersey')) ?? TEXT_STYLES[1], kit.tagline, null);
    }
    app.toast('ok', `${list.length} team weapon${list.length === 1 ? '' : 's'} created`, 'Each opened as its own tab. Review the logo position per weapon, then put them in the game.');
    onClose();
  });
  /** Copies the open document once per member and swaps the chosen text for each member's name. */
  const memberVersions = () => run('Creating member versions', async () => {
    if (!s || !kit?.members?.length) return;
    const texts: string[] = [];
    walkLayers(s.doc.stacks.color ?? [], (l) => { if (l.type === 'text') texts.push(l.text.text); });
    const replace = texts[0] ?? null;
    const bytes = await projectBytes(s, app.appVersion);
    for (const m of kit.members) {
      const p = loadProject(bytes);
      p.doc.id = newId('d');
      p.doc.name = `${s.doc.name} – ${m}`;
      const ns = openSession(p.doc, p.buffers, { notes: p.warnings, original: s.original.color });
      ns.dirty = true;
      const hits: { id: string; upper: boolean }[] = [];
      walkLayers(ns.doc.stacks.color ?? [], (l) => {
        if (l.type !== 'text' || l.text.text !== replace) return;
        // keep the look of the text style: styles in capitals stay in capitals
        const style = TEXT_STYLES.find((t) => t.id === l.preserved?.textStyle);
        hits.push({ id: l.id, upper: style ? !!style.upper : !!replace && replace === replace.toUpperCase() && replace !== replace.toLowerCase() });
      });
      if (hits.length) for (const h of hits) ops.updateText(ns, h.id, { text: h.upper ? m.toUpperCase() : m }, `Name: ${m}`);
      else addStyledText(ns, TEXT_STYLES.find((t) => t.id === (kit.font ?? 'jersey')) ?? TEXT_STYLES[1], m, null);
    }
    app.toast('ok', `${kit.members.length} member versions`, replace ? `“${replace}” was replaced with each name.` : 'Each name was added as text.');
    onClose();
  });

  return (
    <Modal title="Team brand kits" icon="pack" onClose={onClose} width={820} testId="brand-kits"
      footer={<><span className="mr-auto text-[11px] text-dim">Kits are stored in the app on this PC.</span><Button onClick={onClose}>Close</Button></>}>
      <div className="grid grid-cols-[220px_1fr] gap-4">
        <div className="space-y-1">
          {kits.map((k, i) => (
            <button key={i} onClick={() => { setSel(i); setEditing(null); }} className={cx('flex w-full items-center gap-2 rounded-md border p-1.5 text-left', sel === i && !editing ? 'border-accent bg-accent/10' : 'border-line hover:border-line2')}>
              {k.logoDataUrl ? <img src={k.logoDataUrl} alt="" className="checker h-8 w-8 rounded object-contain" /> : <span className="h-8 w-8 rounded bg-panel3" />}
              <span className="min-w-0 flex-1"><span className="block truncate text-[12px]">{k.name}</span><span className="flex h-2 overflow-hidden rounded">{k.colors.map((c, j) => <span key={j} className="flex-1" style={{ background: c }} />)}</span></span>
            </button>
          ))}
          <Button small icon="plus" className="w-full" onClick={() => setEditing({ i: -1, kit: EMPTY_KIT })} data-testid="kit-new">New kit</Button>
        </div>
        <div className="min-w-0 space-y-3">
          {editing ? (
            <KitEditor kit={editing.kit} onSave={save} onCancel={() => setEditing(null)} />
          ) : kit ? (
            <>
              <div className="flex items-center gap-2">
                <span className="text-[14px] font-semibold">{kit.name}</span>
                {kit.tagline && <Badge>{kit.tagline}</Badge>}
                <span className="flex-1" />
                <Button small onClick={() => setEditing({ i: sel, kit })}>Edit</Button>
                <Button small variant="ghost" icon="trash" onClick={() => { void app.updateSettings({ brandingKits: kits.filter((_, i) => i !== sel) }); setSel(0); }} title="Delete kit" />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1 rounded-md border border-line p-2">
                  <div className="text-[12px] font-semibold">This weapon</div>
                  <div className="text-[11px] text-mute">Team colours on the design, the logo and the tag.</div>
                  <Button small variant="primary" disabled={!s || !!busy} onClick={() => void applyHere()} data-testid="kit-apply">Apply</Button>
                </div>
                <div className="space-y-1 rounded-md border border-line p-2">
                  <div className="text-[12px] font-semibold">Member versions</div>
                  <div className="text-[11px] text-mute">{kit.members?.length ? `One copy of this weapon per member (${kit.members.length}), each with their name.` : 'Add member gamertags to the kit first.'}</div>
                  <Button small disabled={!s || !kit.members?.length || !!busy} onClick={() => void memberVersions()} data-testid="kit-members-go">Create {kit.members?.length ?? 0}</Button>
                </div>
                <div className="space-y-1 rounded-md border border-line p-2">
                  <div className="text-[12px] font-semibold">Several weapons</div>
                  <div className="text-[11px] text-mute">A skin for each weapon you tick below.</div>
                  <Button small disabled={!weapons.length || !!busy} onClick={() => void applyToWeapons()} data-testid="kit-weapons-go">Create {weapons.length}</Button>
                </div>
              </div>
              {app.index ? (
                <div className="grid max-h-56 grid-cols-3 gap-1 overflow-y-auto rounded border border-line p-1">
                  {thumbs.map((w) => (
                    <label key={w.id} className="flex items-center gap-1.5 rounded px-1 py-0.5 text-[11px] hover:bg-panel2">
                      <input type="checkbox" checked={weapons.includes(w.id)} onChange={(e) => setWeapons(e.target.checked ? [...weapons, w.id] : weapons.filter((x) => x !== w.id))} />
                      <span className="truncate">{w.displayName}</span>
                    </label>
                  ))}
                </div>
              ) : <div className="text-[11px] text-dim">Set up the game folder to make team weapons.</div>}
              {kit.logoDataUrl && <div className="text-[10px] text-dim">Logo preview: <img src={kit.logoDataUrl} alt="" className="checker inline h-6 w-6 object-contain align-middle" /></div>}
              {busy && <Progress value={-1} label={`${busy}…`} />}
            </>
          ) : <Empty icon="pack" title="No kits yet">Make a kit with your team colours, logo and gamertags.</Empty>}
        </div>
      </div>
    </Modal>
  );
}


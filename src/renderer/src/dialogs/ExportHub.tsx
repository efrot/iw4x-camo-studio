/**
 * "Put it in the game": one place that checks the design (Ready / Attention needed / Cannot install
 * yet), explains each finding in plain words with a fix, and offers the export that matches what
 * the user wants to do (play with it, share it, edit it elsewhere, keep a backup, take a picture).
 */
import { useEffect, useState } from 'react';
import { savePack } from '@shared/document/project';
import { resizeRaster } from '@shared/image/raster';
import { walkLayers } from '@shared/document/model';
import { api, errorMessage } from '../lib/api';
import { useApp, useDocs } from '../state/app';
import { useModel } from '../state/model';
import type { DocSession } from '../engine/session';
import { checkPlanned, encodePlan, planExport, projectBytes, type ExportPlan } from '../engine/exporter';
import { compute } from '../engine/compute';
import { saveSession } from '../engine/fileActions';
import { Badge, Button, Modal, Progress, cx } from '../ui/kit';
import { Icon, type IconName } from '../ui/icons';
import { fontAvailable } from '../creative/TextPanel';

export type CheckLevel = 'ok' | 'warn' | 'error';
export interface CheckItem {
  level: CheckLevel;
  title: string;
  detail?: string;
  fix?: { label: string; run: () => void };
}

/** Everything that decides whether the design can go into the game, in plain words. */
export function compatibility(s: DocSession, plan: ExportPlan | null, gameDir: string | null): CheckItem[] {
  const app = useApp.getState();
  const out: CheckItem[] = [];
  if (!gameDir) out.push({ level: 'error', title: 'No game folder set', detail: 'The app needs your MW2 / IW4x folder to install. You can still save files and copy them yourself.', fix: { label: 'Set up game folder', run: () => { app.closeDialog(); app.setScreen('setup'); } } });
  else out.push({ level: 'ok', title: 'Game folder found', detail: gameDir });
  if (plan) {
    const enabled = plan.images.filter((p) => p.enabled);
    if (!enabled.length) out.push({ level: 'error', title: 'Nothing to install', detail: 'This document has no image to write. Pick a camo slot or weapon texture as target.' });
    for (const p of enabled) {
      const c = checkPlanned(p);
      for (const e of c.errors) out.push({ level: 'error', title: `${p.label}: cannot be written`, detail: e, fix: { label: 'Open advanced export', run: () => app.openDialog('export') } });
      for (const w of c.warnings) out.push({ level: 'warn', title: p.label, detail: w });
      if (!c.errors.length && !c.warnings.length) out.push({ level: 'ok', title: `${p.label} is game-ready`, detail: `${p.target.name}.iwi · ${p.target.width}×${p.target.height} · ${p.target.format}` });
      if (p.affected.length > 1) out.push({ level: 'warn', title: `Shared by ${p.affected.length} weapons`, detail: `Changing ${p.target.name} also changes: ${p.affected.slice(0, 8).join(', ')}${p.affected.length > 8 ? '…' : ''}.${s.doc.kind === 'camo' ? ' That is how camo slots work in MW2.' : ''}` });
    }
  }
  const missingFonts = new Set<string>();
  walkLayers(s.doc.stacks.color ?? [], (l) => { if (l.type === 'text' && !fontAvailable(l.text.font)) missingFonts.add(l.text.font); });
  if (missingFonts.size) out.push({ level: 'warn', title: 'Font not installed', detail: `${[...missingFonts].join(', ')}: the text keeps its saved look, but editing it would switch to a fallback font.` });
  const b = useModel.getState().binding;
  if (b?.generic) out.push({ level: 'warn', title: 'Previewed on a stand-in model', detail: 'The real weapon model could not be loaded, so the preview may differ from the game.' });
  if (s.dirty) out.push({ level: 'warn', title: 'Project not saved', detail: 'Installing works without saving, but save the project to edit this design later.', fix: { label: 'Save project', run: () => void saveSession(s) } });
  return out;
}

export function verdict(items: CheckItem[]): { level: CheckLevel; label: string } {
  if (items.some((i) => i.level === 'error')) return { level: 'error', label: 'Cannot install yet' };
  if (items.some((i) => i.level === 'warn')) return { level: 'warn', label: 'Attention needed' };
  return { level: 'ok', label: 'Ready' };
}

const LEVEL_ICON: Record<CheckLevel, IconName> = { ok: 'check', warn: 'warn', error: 'close' };
const LEVEL_COLOR: Record<CheckLevel, string> = { ok: 'text-ok', warn: 'text-warn', error: 'text-err' };

function Intent({ icon, title, children, onClick, primary, disabled, testId }: { icon: IconName; title: string; children: React.ReactNode; onClick: () => void; primary?: boolean; disabled?: boolean; testId?: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} data-testid={testId}
      className={cx('flex items-start gap-3 rounded-lg border p-3 text-left focus-ring disabled:opacity-40', primary ? 'border-accent bg-accent/10 hover:bg-accent/15' : 'border-line bg-panel2 hover:border-line2')}>
      <span className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-md', primary ? 'bg-accent text-black' : 'bg-panel3 text-accent')}><Icon name={icon} size={18} /></span>
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold">{title}</span>
        <span className="block text-[11px] text-mute">{children}</span>
      </span>
    </button>
  );
}

export function ExportHubDialog({ onClose }: { onClose: () => void }) {
  const s = useDocs((d) => d.active());
  const app = useApp();
  const [plan, setPlan] = useState<ExportPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (!s) return;
    let live = true;
    planExport(s, app.index).then((p) => live && setPlan(p)).catch((e) => live && setPlanError(errorMessage(e)));
    return () => { live = false; };
  }, [s, app.index]);
  if (!s) return null;
  const items = plan ? compatibility(s, plan, app.settings.gameDir) : [];
  if (planError) items.unshift({ level: 'error', title: 'Could not prepare the export', detail: planError });
  const v = verdict(items);
  const canWrite = !!plan && !items.some((i) => i.level === 'error' && i.title !== 'No game folder set');

  const share = async () => {
    if (!plan) return;
    setBusy('Packing for your friends');
    try {
      const project = await projectBytes(s, app.appVersion);
      const thumb = plan.images[0]?.image;
      const preview = thumb ? await compute.png(thumb.width > 256 ? resizeRaster(thumb, 256, Math.round((256 * thumb.height) / thumb.width)) : thumb) : null;
      const images = (await encodePlan(plan)).map((f) => ({ name: `${f.name}.iwi`, bytes: f.bytes }));
      const bytes = savePack({ name: s.doc.name, author: app.settings.gamertag || '', description: `${s.doc.kind === 'camo' ? 'Camo' : 'Weapon skin'}${s.doc.target.weaponName ? ` for ${s.doc.target.weaponName}` : ''}`, app: `IW4X Camo Studio ${app.appVersion}`, items: [{ name: s.doc.name, kind: s.doc.kind, weaponName: s.doc.target.weaponName, target: s.doc.target.image, project, preview }], images });
      const where = await api.files.save({ title: 'Save for sharing', defaultName: `${s.doc.name.replace(/[^A-Za-z0-9_-]+/g, '_')}.iw4camopack`, filters: [{ name: 'Camo pack', extensions: ['iw4camopack'] }], bytes });
      if (where) app.toast('ok', 'Ready to share', `${where}. Friends with the app open it and click Install. Without the app: it is a ZIP; copy its “images” folder into <game>/userraw.`);
    } catch (e) {
      app.toast('err', 'Could not create the share file', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal title="Put it in the game" icon="install" onClose={onClose} width={760} testId="export-hub" footer={<><span className="mr-auto text-[11px] text-dim">The app checks files on disk; it cannot see what a running game shows.</span><Button onClick={onClose}>Close</Button></>}>
      <div className="grid grid-cols-[1fr_300px] gap-4">
        <div className="space-y-2">
          <div className="text-[12px] font-semibold text-mute">What do you want to do?</div>
          <Intent icon="install" primary title="Play with it" testId="intent-play" disabled={!canWrite || !app.settings.gameDir} onClick={() => app.openDialog('install')}>
            Installs into your game (userraw). Original game files stay untouched and anything replaced is backed up.
          </Intent>
          <Intent icon="pack" title="Share with friends" testId="intent-share" disabled={!canWrite || !!busy} onClick={() => void share()}>
            One .iw4camopack file with the game-ready images and the editable project.
          </Intent>
          <Intent icon="layers" title="Edit in another program" testId="intent-edit" onClick={() => app.openDialog('export')}>
            Layered PSD, PNG/TGA/DDS maps, IWD or loose IWI files, with every format option.
          </Intent>
          <Intent icon="save" title="Keep a backup" testId="intent-backup" onClick={() => void saveSession(s, true)}>
            Saves the project (.iw4camo) with all layers, so you can change it later.
          </Intent>
          <Intent icon="camera" title="Take a picture" testId="intent-picture" onClick={() => app.openDialog('showcase')}>
            Showcase image or turntable video for Discord or social media.
          </Intent>
          {busy && <Progress value={-1} label={`${busy}…`} />}
        </div>
        <div className="space-y-2" data-testid="compat">
          <div className={cx('flex items-center gap-2 rounded-md border p-2', v.level === 'ok' ? 'border-ok/40 bg-ok/10' : v.level === 'warn' ? 'border-warn/40 bg-warn/10' : 'border-err/40 bg-err/10')}>
            <Icon name={LEVEL_ICON[v.level]} className={LEVEL_COLOR[v.level]} />
            <span className="text-[13px] font-semibold" data-testid="compat-verdict">{plan || planError ? v.label : 'Checking…'}</span>
            {plan && <Badge tone={plan.workflow === 'camo-slot' ? 'accent' : 'mute'}>{plan.workflow === 'camo-slot' ? 'Camo slot' : 'Weapon skin'}</Badge>}
          </div>
          {!plan && !planError && <Progress value={-1} label="Reading the game's original images…" />}
          <div className="max-h-[380px] space-y-1.5 overflow-y-auto pr-1">
            {items.map((it, i) => (
              <div key={i} className="flex gap-2 rounded border border-line bg-panel2 p-2 text-[11px]">
                <Icon name={LEVEL_ICON[it.level]} size={12} className={cx('mt-0.5 shrink-0', LEVEL_COLOR[it.level])} />
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-fg">{it.title}</div>
                  {it.detail && <div className="break-words text-mute">{it.detail}</div>}
                  {it.fix && <button className="mt-0.5 text-accent underline" onClick={it.fix.run}>{it.fix.label}</button>}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

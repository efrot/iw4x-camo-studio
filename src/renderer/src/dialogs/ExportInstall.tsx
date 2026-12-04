/** Export (files) and Install (into the game) dialogs, plus the installed-camo manager. */
import { useCallback, useEffect, useState } from 'react';
import type { ConflictInfo, InstallResult, InstallStatus, InstallTarget } from '@shared/types';
import type { GameFormat } from '@shared/export/textures';
import { fitToTarget } from '@shared/export/textures';
import { formatName } from '@shared/formats/iwi';
import { api, errorMessage } from '../lib/api';
import { useApp, useDocs } from '../state/app';
import type { DocSession } from '../engine/session';
import { buildExportZip, buildIwd, checkPlanned, encodeFlat, encodePlan, planExport, psdBytes, type ExportPlan, type FlatFormat, type PlannedImage } from '../engine/exporter';
import { openRecent, saveSession } from '../engine/fileActions';
import { Badge, Button, Empty, Modal, Progress, Select, Toggle, cx } from '../ui/kit';
import { Icon } from '../ui/icons';

const SIZES = [64, 128, 256, 512, 1024, 2048, 4096];
const FORMATS: { value: GameFormat; label: string }[] = [
  { value: 'DXT1', label: 'DXT1 (no alpha, smallest)' },
  { value: 'DXT3', label: 'DXT3 (sharp alpha)' },
  { value: 'DXT5', label: 'DXT5 (smooth alpha)' },
  { value: 'RGBA', label: 'RGBA (uncompressed)' },
];

/** Builds the export plan for a session and lets each output be edited. */
function usePlan(s: DocSession | null) {
  const index = useApp((a) => a.index);
  const [plan, setPlan] = useState<ExportPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!s) return;
    let live = true;
    planExport(s, index).then((p) => live && setPlan(p)).catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [s, index]);
  const update = useCallback((i: number, fn: (p: PlannedImage) => PlannedImage) => setPlan((p) => (p ? { ...p, images: p.images.map((x, j) => (j === i ? fn(x) : x)) } : p)), []);
  const blocking = plan ? plan.images.filter((p) => p.enabled).some((p) => checkPlanned(p).errors.length > 0) : true;
  return { plan, update, error, blocking };
}

function PlannedRow({ p, onChange, compact }: { p: PlannedImage; onChange: (fn: (p: PlannedImage) => PlannedImage) => void; compact?: boolean }) {
  const check = checkPlanned(p);
  const t = p.target;
  const setT = (patch: Partial<typeof t>) => onChange((x) => ({ ...x, target: { ...x.target, ...patch } }));
  return (
    <div className={cx('space-y-2 rounded-md border bg-panel2 p-3', check.errors.length ? 'border-err/50' : 'border-line')}>
      <div className="flex items-center gap-2">
        <input type="checkbox" checked={p.enabled} onChange={(e) => onChange((x) => ({ ...x, enabled: e.target.checked }))} aria-label={`Include ${p.label}`} />
        <span className="font-semibold">{p.label}</span>
        <span className="flex-1" />
        {p.original ? <Badge tone="ok">replaces game image</Badge> : <Badge tone="accent">new image</Badge>}
      </div>
      {p.enabled && (
        <>
          <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5">
            <span className="text-mute">Game image name</span>
            <input className="font-mono" value={t.name} onChange={(e) => setT({ name: e.target.value.toLowerCase() })} spellCheck={false} aria-label="Game image name" />
            {!compact && (
              <>
                <span className="text-mute">Format</span>
                <Select value={t.format} onChange={(format) => setT({ format })} options={FORMATS} />
                <span className="text-mute">Size</span>
                <div className="flex items-center gap-1">
                  <select value={t.width} onChange={(e) => setT({ width: +e.target.value })} aria-label="Width">{[...new Set([...SIZES, t.width])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>{v}</option>)}</select>
                  ×
                  <select value={t.height} onChange={(e) => setT({ height: +e.target.value })} aria-label="Height">{[...new Set([...SIZES, t.height])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>{v}</option>)}</select>
                  <span className="ml-2 text-[11px] text-dim">document {p.image.width}×{p.image.height}</span>
                </div>
                <span className="text-mute">Mipmaps</span>
                <Toggle label={t.mipmaps ? 'Generated (gamma-correct)' : 'None'} checked={t.mipmaps} onChange={(mipmaps) => setT({ mipmaps, flags: mipmaps ? t.flags & ~0x2 : t.flags | 0x2 })} />
              </>
            )}
          </div>
          {p.original && (
            <div className="text-[11px] text-dim">
              Original: {p.original.width}×{p.original.height} {formatName(p.original.format)} · flags 0x{p.original.flags.toString(16)} · {p.originalSource}
            </div>
          )}
          {p.affected.length > 1 && (
            <div className="flex gap-1.5 text-[11px] text-warn"><Icon name="info" size={12} className="mt-0.5 shrink-0" />Shared by {p.affected.length} weapons: {p.affected.slice(0, 12).join(', ')}{p.affected.length > 12 ? '…' : ''}</div>
          )}
          {check.errors.map((e, i) => <div key={`e${i}`} className="text-[11px] text-err">✕ {e}</div>)}
          {check.warnings.map((e, i) => <div key={`w${i}`} className="text-[11px] text-warn">! {e}</div>)}
          {!compact && check.info.map((e, i) => <div key={`i${i}`} className="text-[11px] text-dim">· {e}</div>)}
        </>
      )}
    </div>
  );
}

const stem = (s: DocSession) => s.doc.name.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'camo';

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const s = useDocs((d) => d.active());
  const app = useApp();
  const { plan, update, error, blocking } = usePlan(s);
  const [busy, setBusy] = useState<string | null>(null);
  const [flat, setFlat] = useState<FlatFormat>('png');
  if (!s) return null;
  const enabled = plan?.images.filter((p) => p.enabled) ?? [];

  const run = async (label: string, fn: () => Promise<string | null | void>) => {
    setBusy(label);
    try {
      const where = await fn();
      if (where) app.toast('ok', `${label} saved`, where);
    } catch (err) {
      app.toast('err', `${label} failed`, errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const saveIwd = () => run('IWD', async () => {
    const files = await encodePlan(plan!);
    return api.files.save({ title: 'Save IWD', defaultName: `z_${stem(s)}.iwd`, filters: [{ name: 'IWD archive', extensions: ['iwd'] }], bytes: buildIwd(files) });
  });
  const saveIwis = () => run('IWI files', async () => {
    const files = await encodePlan(plan!);
    return api.files.saveToFolder({ title: 'Choose a folder for the .iwi files', files: files.map((f) => ({ name: `${f.name}.iwi`, bytes: f.bytes })) });
  });
  const saveZip = () => run('ZIP', async () => {
    const bytes = await buildExportZip(plan!, s, app.appVersion);
    return api.files.save({ title: 'Save ZIP', defaultName: `${stem(s)}_export.zip`, filters: [{ name: 'ZIP', extensions: ['zip'] }], bytes });
  });
  const saveFlat = () => run(flat.toUpperCase(), async () => {
    const files: { name: string; bytes: Uint8Array }[] = [];
    for (const p of enabled) files.push({ name: `${p.target.name}.${flat}`, bytes: await encodeFlat(fitToTarget(p.image, p.target), flat, p.target) });
    if (files.length === 1) return api.files.save({ title: `Save ${flat.toUpperCase()}`, defaultName: files[0].name, filters: [{ name: flat.toUpperCase(), extensions: [flat] }], bytes: files[0].bytes });
    return api.files.saveToFolder({ title: `Choose a folder for the ${flat.toUpperCase()} files`, files });
  });
  const savePsd = (psb: boolean) => run(psb ? 'PSB' : 'PSD', async () => {
    const r = psdBytes(s, psb);
    const where = await api.files.save({ title: 'Save layered file', defaultName: `${stem(s)}.${psb ? 'psb' : 'psd'}`, filters: [{ name: psb ? 'Large document (PSB)' : 'Photoshop (PSD)', extensions: [psb ? 'psb' : 'psd'] }], bytes: r.bytes });
    if (where && r.notes.length) app.openDialog('import-report', { kind: 'notes', title: 'Layered export notes', notes: r.notes });
    return where;
  });

  return (
    <Modal title="Export" icon="export" onClose={onClose} width={720} testId="export-dialog"
      footer={<><span className="mr-auto text-[11px] text-dim">{busy ? `Encoding ${busy}…` : 'Exports never touch the game folder. Use Install for that.'}</span><Button variant="ghost" onClick={onClose}>Close</Button></>}>
      <div className="space-y-4">
        {error && <div className="text-err">{error}</div>}
        {!plan && !error && <Progress value={-1} label="Reading the original game images…" />}
        {plan && (
          <>
            <div className="flex items-center gap-2 text-[12px]">
              <Badge tone="accent">{plan.workflow === 'camo-slot' ? 'Replace a camo slot' : 'Weapon-specific texture'}</Badge>
              <span className="text-mute">{plan.workflow === 'camo-slot' ? 'The tile replaces this camo for every weapon that uses it.' : 'Only models using this texture change.'}</span>
            </div>
            <div className="space-y-2">{plan.images.map((p, i) => <PlannedRow key={i} p={p} onChange={(fn) => update(i, fn)} />)}</div>
            {plan.notes.map((n, i) => <div key={i} className="flex gap-1.5 text-[11px] text-mute"><Icon name="info" size={12} className="mt-0.5 shrink-0" />{n}</div>)}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5 rounded-md border border-line p-3">
                <div className="font-semibold">Game-ready</div>
                <Button className="w-full" variant="primary" icon="pack" disabled={!!busy || blocking || !enabled.length} onClick={() => void saveIwd()} data-testid="export-iwd">IWD archive (images/*.iwi)</Button>
                <Button className="w-full" icon="image" disabled={!!busy || blocking || !enabled.length} onClick={() => void saveIwis()}>Loose .iwi files</Button>
                <Button className="w-full" icon="export" disabled={!!busy || blocking || !enabled.length} onClick={() => void saveZip()}>ZIP (IWI + PNG + readme)</Button>
              </div>
              <div className="space-y-1.5 rounded-md border border-line p-3">
                <div className="font-semibold">For other tools</div>
                <div className="flex gap-1">
                  <Select value={flat} onChange={setFlat} options={[{ value: 'png', label: 'PNG' }, { value: 'tga', label: 'TGA' }, { value: 'dds', label: 'DDS' }]} />
                  <Button className="flex-1" icon="image" disabled={!!busy || !enabled.length} onClick={() => void saveFlat()}>Flattened maps</Button>
                </div>
                <div className="flex gap-1">
                  <Button className="flex-1" icon="layers" disabled={!!busy} onClick={() => void savePsd(false)}>Layered PSD</Button>
                  <Button icon="layers" disabled={!!busy} onClick={() => void savePsd(true)} title="Large document format for >30000 px or >2 GB">PSB</Button>
                </div>
                <Button className="w-full" icon="save" disabled={!!busy} onClick={() => void saveSession(s, true)}>Project (.iw4camo)</Button>
              </div>
            </div>
            {busy && <Progress value={-1} label={`Encoding ${busy}…`} />}
          </>
        )}
      </div>
    </Modal>
  );
}

export function targetLabel(t: InstallTarget): string {
  return t.kind === 'userraw' ? 'userraw (loose files)' : `mod “${t.mod}”`;
}

export function InstallDialog({ onClose }: { onClose: () => void }) {
  const s = useDocs((d) => d.active());
  const app = useApp();
  const { plan, update, error, blocking } = usePlan(s);
  const [mods, setMods] = useState<string[]>([]);
  const [target, setTarget] = useState<InstallTarget>(app.settings.defaultInstallTarget);
  const [conflicts, setConflicts] = useState<ConflictInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<InstallResult | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void api.install.mods().then(setMods).catch(() => setMods([]));
  }, []);
  const paths = plan?.images.filter((p) => p.enabled).map((p) => `images/${p.target.name}.iwi`) ?? [];
  const pathKey = paths.join('|');
  useEffect(() => {
    if (!app.settings.gameDir || !pathKey) return setConflicts(null);
    let live = true;
    api.install.conflicts(pathKey.split('|'), target).then((c) => live && setConflicts(c)).catch(() => live && setConflicts(null));
    return () => {
      live = false;
    };
  }, [pathKey, target, app.settings.gameDir]);

  if (!s) return null;
  if (!app.settings.gameDir)
    return (
      <Modal title="Install to IW4x" icon="install" onClose={onClose} testId="install-dialog" footer={<><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="primary" onClick={() => { onClose(); app.setScreen('setup'); }}>Set up game folder</Button></>}>
        <Empty icon="install" title="No game folder set">Installing needs your MW2 / IW4x folder. You can still export an IWD or IWI files and copy them by hand.</Empty>
      </Modal>
    );

  const install = async () => {
    if (!plan) return;
    setBusy(true);
    setErr(null);
    try {
      const files = await encodePlan(plan);
      const r = await api.install.install({ label: s.doc.name, projectName: s.doc.name, projectPath: s.filePath ?? undefined, target, files: files.map((f) => ({ path: f.path, bytes: f.bytes })) });
      setResult(r);
      if (!app.settings.defaultInstallTarget || JSON.stringify(app.settings.defaultInstallTarget) !== JSON.stringify(target)) void app.updateSettings({ defaultInstallTarget: target });
      app.toast(r.verified ? 'ok' : 'warn', r.verified ? 'Installed and verified on disk' : 'Installed with warnings', targetLabel(target));
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const targetValue = target.kind === 'userraw' ? 'userraw' : `mod:${target.mod}`;
  return (
    <Modal title="Install to IW4x" icon="install" onClose={onClose} width={680} testId="install-dialog"
      footer={result ? <><Button onClick={() => void api.game.openFolder('game')}>Open game folder</Button><Button variant="primary" onClick={onClose}>Done</Button></> : <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" icon="install" disabled={busy || blocking || !paths.length} onClick={() => void install()} data-testid="do-install">{busy ? 'Installing…' : `Install ${paths.length} file${paths.length === 1 ? '' : 's'}`}</Button></>}>
      {result ? (
        <div className="space-y-3" data-testid="install-result">
          <div className={cx('flex items-center gap-2 text-[14px] font-semibold', result.verified ? 'text-ok' : 'text-warn')}>
            <Icon name={result.verified ? 'check' : 'warn'} />{result.verified ? 'Installed — every file was read back and its checksum matches.' : 'Installed, but verification reported problems.'}
          </div>
          <div className="space-y-0.5 rounded border border-line bg-panel2 p-2 font-mono text-[11px]">
            {result.record.files.map((f) => <div key={f.path}>{f.absPath}{f.backupPath ? '  (previous file backed up)' : ''}</div>)}
          </div>
          {result.messages.map((m, i) => <div key={i} className="text-[12px] text-mute">• {m}</div>)}
          <div className="rounded border border-line p-3 text-[12px] text-mute">
            <b className="text-fg">Next:</b> start IW4x{target.kind === 'mod' ? ` and load the mod “${target.mod}”` : ''}, open Create-a-Class and pick the camo. Images are loaded when a map loads, so restart the map (or the game) if it was running.
            This app checks the files on disk; it cannot confirm what the running game displays.
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {error && <div className="text-err">{error}</div>}
          {!plan && !error && <Progress value={-1} label="Preparing…" />}
          {plan && (
            <>
              <Select label="Install into" value={targetValue} onChange={(v) => setTarget(v === 'userraw' ? { kind: 'userraw' } : { kind: 'mod', mod: v.slice(4) })}
                options={[{ value: 'userraw', label: 'userraw — loose files, active in every game mode' }, ...mods.map((m) => ({ value: `mod:${m}`, label: `mods/${m} — only while this mod is loaded` }))]} />
              <div className="text-[11px] text-dim">
                {target.kind === 'userraw' ? 'Writes <game>/userraw/images/*.iwi. The IW4x client searches userraw after main/, so these replace the stock images. Servers that ship their own IWD for the same image still win.' : `Writes mods/${target.mod}/z_iw4xcamostudio.iwd, loaded after the mod's own IWDs.`}
              </div>
              <div className="space-y-2">{plan.images.map((p, i) => <PlannedRow key={i} p={p} onChange={(fn) => update(i, fn)} compact />)}</div>
              {conflicts && conflicts.length > 0 && (
                <div className="space-y-1 rounded border border-warn/40 bg-warn/10 p-3">
                  <div className="font-semibold text-warn">Other copies of these images</div>
                  {conflicts.map((c) => (
                    <div key={c.path} className="text-[11px]"><span className="font-mono">{c.path}</span>: {c.note}<div className="pl-3 font-mono text-dim">{c.locations.join(' · ')}</div></div>
                  ))}
                </div>
              )}
              <div className="flex gap-1.5 text-[11px] text-mute"><Icon name="lock" size={12} className="mt-0.5 shrink-0" />Original game archives are never changed. Files this replaces are backed up, and Tools → Installed camos removes the install and restores them.</div>
              {err && <div className="rounded border border-err/40 bg-err/10 p-2 text-err">{err}</div>}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

export function ManagerDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const [list, setList] = useState<InstallStatus[] | null>(null);
  const [foreign, setForeign] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!app.settings.gameDir) return setList([]);
    void api.install.status().then(setList).catch((e) => app.toast('err', 'Could not read installs', errorMessage(e)));
    void api.install.foreign().then(setForeign).catch(() => setForeign([]));
  }, [app]);
  useEffect(load, [load]);
  const uninstall = async (id: string) => {
    if (!(await useApp.getState().askConfirm('Remove this install?', 'Files it replaced are restored from the backup.', 'Remove', true))) return;
    setBusy(id);
    try {
      const notes = await api.install.uninstall(id);
      app.toast('ok', 'Removed', notes.join(' · ') || undefined);
      load();
    } catch (e) {
      app.toast('err', 'Uninstall failed', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const active = list?.filter((x) => x.record.status === 'active') ?? [];
  const removed = list?.filter((x) => x.record.status !== 'active') ?? [];
  return (
    <Modal title="Installed camos" icon="install" onClose={onClose} width={720} testId="manager-dialog"
      footer={<><Button variant="ghost" icon="folder" onClick={() => void api.game.openFolder('userraw')} disabled={!app.settings.gameDir}>Open userraw</Button><Button onClick={onClose}>Close</Button></>}>
      {!app.settings.gameDir ? <Empty icon="install" title="No game folder set" /> : !list ? <Progress value={-1} label="Checking files…" /> : (
        <div className="space-y-3">
          {active.length === 0 && <Empty icon="install" title="Nothing installed yet">Install a camo from the editor and it appears here.</Empty>}
          {active.map(({ record, files }) => {
            const bad = files.filter((f) => f.state !== 'ok');
            return (
              <div key={record.id} className="space-y-1 rounded-md border border-line bg-panel2 p-3">
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{record.label}</span>
                  <Badge>{targetLabel(record.target)}</Badge>
                  {bad.length ? <Badge tone="warn">{bad.length} changed</Badge> : <Badge tone="ok">intact</Badge>}
                  <span className="flex-1" />
                  <span className="text-[11px] text-dim">{new Date(record.installedAt).toLocaleString()}</span>
                  <Button small variant="danger" icon="trash" disabled={busy === record.id} onClick={() => void uninstall(record.id)}>Uninstall</Button>
                </div>
                {files.map((f) => (
                  <div key={f.path} className="flex items-center gap-2 font-mono text-[11px]">
                    <span className={f.state === 'ok' ? 'text-ok' : 'text-warn'}>{f.state === 'ok' ? '✓' : f.state === 'missing' ? 'missing' : 'modified'}</span>
                    <span className="text-mute">{f.path}</span>
                    {record.files.find((r) => r.path === f.path)?.backupPath && <span className="text-dim">· backup kept</span>}
                  </div>
                ))}
                {record.projectPath && <button className="text-[11px] text-accent hover:underline" onClick={() => void openRecent(record.projectPath!)}>Open project</button>}
              </div>
            );
          })}
          {foreign.length > 0 && (
            <details className="rounded border border-line p-2 text-[11px] text-mute">
              <summary className="cursor-pointer">{foreign.length} other custom images in userraw/images (not installed by this app — left untouched)</summary>
              <div className="mt-1 font-mono">{foreign.join(', ')}</div>
            </details>
          )}
          {removed.length > 0 && <div className="text-[11px] text-dim">{removed.length} earlier install{removed.length === 1 ? ' was' : 's were'} removed.</div>}
        </div>
      )}
    </Modal>
  );
}

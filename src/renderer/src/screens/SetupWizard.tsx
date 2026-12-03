/** First-launch setup: find the game, validate it, locate the asset extractor, build the weapon database. */
import { useEffect, useState } from 'react';
import type { DetectedInstall, InstallValidation, ProgressEvent } from '@shared/types';
import { api, errorMessage } from '../lib/api';
import { useApp } from '../state/app';
import { clearGameImageCache } from '../engine/images';
import { clearGameTextures } from '../viewport/textures';
import { Badge, Button, Progress, Toggle, cx } from '../ui/kit';
import { Icon } from '../ui/icons';

type Step = 'welcome' | 'game' | 'tools' | 'index' | 'done';
const STEPS: { id: Step; label: string }[] = [
  { id: 'welcome', label: 'Welcome' },
  { id: 'game', label: 'Game folder' },
  { id: 'tools', label: 'Extractor' },
  { id: 'index', label: 'Weapon database' },
  { id: 'done', label: 'Done' },
];

function ValidationView({ v }: { v: InstallValidation }) {
  return (
    <div className="space-y-2 rounded-md border border-line bg-panel2 p-3">
      <div className="flex items-center gap-2">
        {v.ok ? <Icon name="check" className="text-ok" /> : <Icon name="warn" className="text-err" />}
        <span className="font-mono text-[11px]">{v.dir}</span>
      </div>
      <div className="flex flex-wrap gap-1">
        {v.clients.map((c) => <Badge key={c} tone="ok">{c}</Badge>)}
        {v.hasIw4x && <Badge tone="accent">IW4x</Badge>}
        <Badge>{v.iwdCount} IWDs</Badge>
        <Badge>{v.zonesFound.length} zones</Badge>
        {v.mods.length > 0 && <Badge>{v.mods.length} mods</Badge>}
        {v.unlinkerPath && <Badge tone="ok">extractor found</Badge>}
      </div>
      {v.errors.map((e, i) => <div key={i} className="text-[12px] text-err">• {e}</div>)}
      {v.warnings.map((w, i) => <div key={i} className="text-[12px] text-warn">• {w}</div>)}
    </div>
  );
}

export function SetupWizard() {
  const app = useApp();
  const [step, setStep] = useState<Step>('welcome');
  const [detected, setDetected] = useState<DetectedInstall[] | null>(null);
  const [dir, setDir] = useState<string | null>(app.settings.gameDir);
  const [validation, setValidation] = useState<InstallValidation | null>(null);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [includeMods, setIncludeMods] = useState(true);
  const [building, setBuilding] = useState(false);
  const [summary, setSummary] = useState<{ weapons: number; warnings: string[] } | null>(null);

  useEffect(() => {
    if (step !== 'game' || detected) return;
    void api.game.detect().then((d) => {
      setDetected(d);
      if (!dir && d.length) {
        const best = d.find((x) => x.validation.ok) ?? d[0];
        setDir(best.dir);
      }
    }).catch((e) => setError(errorMessage(e)));
  }, [step, detected, dir]);

  useEffect(() => {
    if (!dir) return setValidation(null);
    void api.game.validate(dir).then(setValidation).catch((e) => setError(errorMessage(e)));
  }, [dir, app.settings.unlinkerPath]);

  useEffect(() => api.game.onProgress((e) => setProgress(e)), []);

  const chooseDir = async () => {
    const d = await api.game.chooseDir();
    if (d) setDir(d);
  };
  const chooseUnlinker = async () => {
    const p = await api.game.chooseUnlinker();
    if (p) await app.updateSettings({ unlinkerPath: p });
  };
  const useGame = async () => {
    if (!dir) return;
    await app.updateSettings({ gameDir: dir });
    setStep('tools');
  };
  const build = async () => {
    setError(null);
    setBuilding(true);
    setProgress({ task: 'index', stage: 'Starting', progress: 0 });
    try {
      const idx = await api.game.buildIndex({ includeMods });
      clearGameImageCache();
      clearGameTextures();
      app.setIndex(idx);
      setSummary({ weapons: idx.weapons.length, warnings: idx.warnings });
      await app.updateSettings({ setupComplete: true });
      setStep('done');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBuilding(false);
      setProgress(null);
    }
  };
  const skip = async () => {
    await app.updateSettings({ setupComplete: true });
    app.setScreen('home');
  };

  const idx = STEPS.findIndex((s) => s.id === step);

  return (
    <div className="flex h-full items-center justify-center bg-bg p-6" data-testid="setup-wizard">
      <div className="flex h-[min(640px,92vh)] w-[min(880px,96vw)] overflow-hidden rounded-xl border border-line2 bg-panel shadow-2xl">
        <div className="flex w-56 shrink-0 flex-col gap-1 border-r border-line bg-panel2 p-4">
          <div className="mb-4 flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-accent text-black"><Icon name="palette" size={18} /></span>
            <div>
              <div className="font-semibold">IW4X Camo Studio</div>
              <div className="text-[11px] text-dim">Setup</div>
            </div>
          </div>
          {STEPS.map((s, i) => (
            <div key={s.id} className={cx('flex items-center gap-2 rounded px-2 py-1.5', s.id === step ? 'bg-accent/15 text-fg' : i < idx ? 'text-mute' : 'text-dim')}>
              <span className={cx('flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold', i < idx ? 'bg-ok text-black' : s.id === step ? 'bg-accent text-black' : 'bg-line')}>{i < idx ? '✓' : i + 1}</span>
              {s.label}
            </div>
          ))}
          <div className="flex-1" />
          <button className="text-left text-[11px] text-mute hover:text-fg" onClick={() => void skip()} data-testid="skip-setup">Continue without a game install →</button>
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto p-6">
            {step === 'welcome' && (
              <div className="space-y-4">
                <h1 className="text-xl font-semibold">Welcome</h1>
                <p className="text-mute">IW4X Camo Studio creates, previews and installs weapon camouflage for Call of Duty: Modern Warfare 2 (2009) on IW4x.</p>
                <ul className="space-y-2 text-[12px]">
                  <li className="flex gap-2"><Icon name="weapon" className="mt-0.5 shrink-0 text-accent" />It reads weapons, models and textures from <b>your own</b> game installation. No game files are included with or uploaded by the app.</li>
                  <li className="flex gap-2"><Icon name="lock" className="mt-0.5 shrink-0 text-accent" />Nothing in the game folder changes until you click Install. Every install backs up what it replaces and can be removed again.</li>
                  <li className="flex gap-2"><Icon name="cube" className="mt-0.5 shrink-0 text-accent" />Models and materials are extracted once into a local cache with OpenAssetTools (a separate open-source program).</li>
                  <li className="flex gap-2"><Icon name="info" className="mt-0.5 shrink-0 text-accent" />No game? You can still design camos on a generic preview model and export them.</li>
                </ul>
              </div>
            )}
            {step === 'game' && (
              <div className="space-y-4">
                <h1 className="text-xl font-semibold">Game folder</h1>
                <p className="text-mute">Pick the folder that contains iw4x.exe (or iw4mp.exe) and the main / zone folders.</p>
                {!detected && <Progress value={-1} label="Looking for installations (Steam libraries, common folders)…" />}
                {detected && detected.length === 0 && <div className="text-warn">No installation was found automatically.</div>}
                {detected && detected.length > 0 && (
                  <div className="space-y-1">
                    {detected.map((d) => (
                      <button key={d.dir} onClick={() => setDir(d.dir)} className={cx('flex w-full items-center gap-2 rounded border px-3 py-2 text-left', dir === d.dir ? 'border-accent bg-accent/10' : 'border-line hover:border-line2')}>
                        <Icon name={d.validation.ok ? 'check' : 'warn'} className={d.validation.ok ? 'text-ok' : 'text-warn'} />
                        <span className="flex-1 truncate font-mono text-[11px]">{d.dir}</span>
                        <span className="text-[11px] text-dim">{d.source}</span>
                      </button>
                    ))}
                  </div>
                )}
                <Button icon="folder" onClick={() => void chooseDir()}>Browse…</Button>
                {validation && <ValidationView v={validation} />}
              </div>
            )}
            {step === 'tools' && (
              <div className="space-y-4">
                <h1 className="text-xl font-semibold">Asset extractor</h1>
                <p className="text-mute">Weapon models and materials live inside the game's FastFiles. IW4X Camo Studio uses the <b>OpenAssetTools Unlinker</b> (GPL-3.0, run as a separate program) to read them. It is looked for next to the game, in the app folder and on PATH.</p>
                {validation?.unlinkerPath ? (
                  <div className="flex items-center gap-2 rounded border border-ok/40 bg-ok/10 p-3"><Icon name="check" className="text-ok" /><span className="font-mono text-[11px]">{validation.unlinkerPath}</span></div>
                ) : (
                  <div className="space-y-2 rounded border border-warn/40 bg-warn/10 p-3 text-[12px]">
                    <div className="text-warn">Unlinker.exe was not found.</div>
                    <div className="text-mute">Download OpenAssetTools from its GitHub releases page (github.com/Laupetin/OpenAssetTools), extract it anywhere, then choose Unlinker.exe here.</div>
                  </div>
                )}
                <Button icon="folder" onClick={() => void chooseUnlinker()}>Choose Unlinker.exe…</Button>
                <Toggle label="Also index weapons from installed mods" checked={includeMods} onChange={setIncludeMods} />
              </div>
            )}
            {step === 'index' && (
              <div className="space-y-4">
                <h1 className="text-xl font-semibold">Weapon database</h1>
                <p className="text-mute">The app now reads the weapon definitions, camo table, models and materials. This takes a minute or two the first time; afterwards it only reruns when the game files change.</p>
                {progress && <Progress value={progress.progress} label={`${progress.stage}${progress.detail ? ` — ${progress.detail}` : ''}`} />}
                {!building && !progress && <Button variant="primary" icon="play" onClick={() => void build()} data-testid="build-index">Build weapon database</Button>}
                {building && <Button variant="danger" onClick={() => void api.game.cancel()}>Cancel</Button>}
              </div>
            )}
            {step === 'done' && summary && (
              <div className="space-y-4">
                <h1 className="text-xl font-semibold">Ready</h1>
                <p>Found <b>{summary.weapons}</b> weapons with their camo slots and textures.</p>
                {summary.warnings.length > 0 && (
                  <details className="rounded border border-line bg-panel2 p-2 text-[11px] text-mute">
                    <summary className="cursor-pointer">{summary.warnings.length} notes from indexing</summary>
                    <div className="mt-1 max-h-60 space-y-0.5 overflow-y-auto">{summary.warnings.map((w, i) => <div key={i}>{w}</div>)}</div>
                  </details>
                )}
              </div>
            )}
            {error && <div className="mt-4 rounded border border-err/40 bg-err/10 p-3 text-[12px] text-err">{error}</div>}
          </div>
          <div className="flex items-center justify-between border-t border-line p-4">
            <Button variant="ghost" disabled={idx === 0 || building || step === 'done'} onClick={() => setStep(STEPS[idx - 1].id)}>Back</Button>
            {step === 'welcome' && <Button variant="primary" onClick={() => setStep('game')} data-testid="setup-next">Get started</Button>}
            {step === 'game' && <Button variant="primary" disabled={!validation?.ok} onClick={() => void useGame()}>Use this folder</Button>}
            {step === 'tools' && <Button variant="primary" disabled={!validation?.unlinkerPath} onClick={() => setStep('index')}>Next</Button>}
            {step === 'index' && <span />}
            {step === 'done' && <Button variant="primary" onClick={() => app.setScreen('home')}>Open the weapon library</Button>}
          </div>
        </div>
      </div>
    </div>
  );
}

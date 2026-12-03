/** Beginner workspace: four guided steps with the essential actions only. */
import { useState } from 'react';
import type { DocSession } from '../engine/session';
import { useApp, useTools, useUi, useView } from '../state/app';
import { useModel } from '../state/model';
import { compute } from '../engine/compute';
import { patternToLayers } from '@shared/generate/generator';
import { STYLE_MAP } from '@shared/generate/styles';
import * as ops from '../engine/layerOps';
import { useSessionTick } from '../engine/hooks';
import { errorMessage } from '../lib/api';
import { saveSession } from '../engine/fileActions';
import { Button, cx } from '../ui/kit';
import { Icon } from '../ui/icons';

const QUICK = ['woodland', 'digital', 'tiger', 'multicam', 'urban', 'hex', 'carbon', 'nebula'];

function Step({ n, title, children, done }: { n: number; title: string; children: React.ReactNode; done?: boolean }) {
  return (
    <div className="border-b border-line p-3">
      <div className="mb-2 flex items-center gap-2">
        <span className={cx('flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold', done ? 'bg-ok text-black' : 'bg-accent text-black')}>{done ? '✓' : n}</span>
        <span className="font-semibold">{title}</span>
      </div>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

export function BeginnerPanel({ s }: { s: DocSession }) {
  useSessionTick(s);
  const app = useApp();
  const binding = useModel((m) => m.binding);
  const view = useView();
  const [busy, setBusy] = useState<string | null>(null);
  const weapon = app.index?.weapons.find((w) => w.id === s.doc.target.weaponId) ?? null;
  const hasEdits = s.history.list().labels.length > 0;

  const quickGenerate = async (style: string) => {
    const st = STYLE_MAP.get(style);
    if (!st) return;
    setBusy(style);
    try {
      const req = { style, seed: Math.floor(Math.random() * 1e6), params: {}, palette: st.palette, scale: s.doc.kind === 'camo' ? 3 : 6, space: 'tile' as const, width: s.doc.width, height: s.doc.height, supersample: 2 };
      const r = await compute.generate(req);
      const layers = patternToLayers(r, req);
      layers.buffers.forEach((b, id) => s.store.set(id, b));
      s.insertLayers([layers.group], `Generate ${st.label}`, s.channel, { underPaint: true });
    } catch (err) {
      app.toast('err', 'Generation failed', errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  /** Brush tool on a paintable layer: the Paint layer, or a new one if the active layer is a group. */
  const startPainting = () => {
    useTools.getState().set({ tool: 'brush', maskEdit: false });
    if (s.channel !== 'color') s.setChannel('color');
    if (s.paintTarget()) return;
    const paint = (s.doc.stacks.color ?? []).find((l) => l.role === 'paint' && l.type === 'raster' && !l.locked);
    if (paint) s.setActiveLayer(paint.id);
    else ops.addRasterLayer(s);
  };

  return (
    <div className="h-full overflow-y-auto" data-testid="beginner-panel">
      <Step n={1} title="Your weapon" done={!!s.doc.target.image}>
        <div className="text-[12px]">{weapon ? weapon.displayName : binding?.generic ? 'Generic preview model' : 'No weapon selected'}</div>
        <div className="text-[11px] text-mute">
          {s.doc.kind === 'camo'
            ? `Camo for the “${s.doc.target.camoSlot ?? '?'}” slot. Every weapon using this camo will show it.`
            : `Texture ${s.doc.target.image ?? '(none)'} of this weapon.`}
        </div>
        <Button small icon="weapon" onClick={() => app.setScreen('home')}>Choose another weapon</Button>
      </Step>
      <Step n={2} title="Create the look" done={hasEdits}>
        <div className="text-[11px] text-mute">Start from a pattern (click again for a new variation):</div>
        <div className="grid grid-cols-2 gap-1">
          {QUICK.map((id) => (
            <Button key={id} small disabled={!!busy} onClick={() => void quickGenerate(id)}>{busy === id ? '…' : STYLE_MAP.get(id)?.label}</Button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-1 pt-1">
          <Button small icon="brush" onClick={startPainting}>Paint</Button>
          <Button small icon="decal" onClick={() => { useApp.getState().setWorkspace('advanced'); useUi.getState().set({ leftTab: 'decals' }); }}>Add a logo</Button>
          <Button small icon="adjust" onClick={() => ops.addAdjustment(s, 'hueSaturation')}>Recolour</Button>
          <Button small icon="undo" disabled={!s.history.canUndo} onClick={() => s.undo()}>Undo</Button>
        </div>
        <div className="text-[11px] text-dim">Paint directly on the 3D weapon or on the flat texture. Use the Layers list on the right to hide or remove parts.</div>
      </Step>
      <Step n={3} title="Check it">
        <div className="grid grid-cols-2 gap-1">
          <Button small icon="split" onClick={() => view.set({ compare: !view.compare })}>{view.compare ? 'Hide compare' : 'Compare'}</Button>
          <Button small icon="rotate" onClick={() => view.set({ autoRotate: !view.autoRotate })}>{view.autoRotate ? 'Stop spin' : 'Turntable'}</Button>
          <Button small icon="person" onClick={() => view.set({ firstPerson: !view.firstPerson })}>First person</Button>
          <Button small icon="camera" onClick={() => app.openDialog('showcase')}>Screenshot</Button>
        </div>
      </Step>
      <Step n={4} title="Use it in game">
        <Button variant="primary" icon="install" className="w-full" onClick={() => app.openDialog('install')}>Install to IW4x</Button>
        <Button icon="export" className="w-full" onClick={() => app.openDialog('export')}>Export files</Button>
        <Button icon="save" className="w-full" onClick={() => void saveSession(s)}>Save project</Button>
        <div className="flex items-start gap-1 text-[11px] text-dim"><Icon name="info" size={12} className="mt-0.5 shrink-0" />Install backs up anything it replaces and can be undone in Tools → Installed camos.</div>
      </Step>
    </div>
  );
}

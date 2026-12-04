/** Preview: camera angles, first person, turntable, before/after comparison, lighting, tile seams, pictures. */
import { useRef, useState } from 'react';
import { seamReport, type SeamReport } from '@shared/design/imageTools';
import * as ops from '../engine/layerOps';
import type { DocSession } from '../engine/session';
import { useSessionTick } from '../engine/hooks';
import { useApp, useView, type RenderMode } from '../state/app';
import { useModel } from '../state/model';
import { Button, Slider, cx } from '../ui/kit';
import { Icon, type IconName } from '../ui/icons';
import { Note, PanelTitle } from './common';

export interface CameraPreset {
  id: string;
  label: string;
  /** degrees around the weapon (0 = the default side), above (+) or below (−), and zoom (1 = fit) */
  az: number;
  el: number;
  dist: number;
}

export const CAMERA_PRESETS: CameraPreset[] = [
  { id: 'hero', label: 'Three-quarter', az: 35, el: 14, dist: 1 },
  { id: 'side', label: 'Side', az: 0, el: 0, dist: 1 },
  { id: 'other-side', label: 'Other side', az: 180, el: 0, dist: 1 },
  { id: 'top', label: 'Top', az: 0, el: 85, dist: 1 },
  { id: 'muzzle', label: 'Muzzle', az: 80, el: 6, dist: 1 },
  { id: 'stock', label: 'Stock', az: -100, el: 10, dist: 1 },
  { id: 'low', label: 'Low angle', az: 25, el: -22, dist: 1 },
  { id: 'close', label: 'Close-up', az: 20, el: 10, dist: 0.5 },
];

export function applyCameraPreset(id: string): boolean {
  const p = CAMERA_PRESETS.find((x) => x.id === id);
  const scene = useModel.getState().scene;
  if (!p || !scene) return false;
  useView.getState().set({ firstPerson: false, autoRotate: false });
  scene.setOrbit(p.az, p.el, p.dist);
  return true;
}

function ViewButton({ icon, label, active, onClick, testId, title }: { icon: IconName; label: string; active?: boolean; onClick: () => void; testId?: string; title?: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={testId} title={title}
      className={cx('flex flex-col items-center gap-1 rounded-md border px-1 py-2 text-[11px] focus-ring', active ? 'border-accent bg-accent/15 text-fg' : 'border-line text-mute hover:border-line2 hover:text-fg')}>
      <Icon name={icon} size={16} />
      {label}
    </button>
  );
}

const SEAM_TEXT: Record<SeamReport['verdict'], string> = {
  seamless: 'Repeats cleanly: no visible seam where the tile meets itself.',
  faint: 'A faint seam may show where the tile repeats.',
  visible: 'A visible seam where the tile repeats.',
};

/** Seam check for camo tiles: measures the wrap-around edges and shows the tile repeated 3×3. */
function TileCheck({ s }: { s: DocSession }) {
  const app = useApp();
  const [r, setR] = useState<{ report: SeamReport; url: string } | null>(null);
  const check = () => {
    s.flush();
    const W = s.doc.width, H = s.doc.height;
    const data = s.composite('color');
    const report = seamReport({ width: W, height: H, data });
    const src = document.createElement('canvas');
    src.width = W;
    src.height = H;
    src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), W, H), 0, 0);
    const t = 96, out = document.createElement('canvas');
    out.width = out.height = t * 3;
    const g = out.getContext('2d')!;
    for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) g.drawImage(src, x * t, y * t, t, t);
    setR({ report, url: out.toDataURL('image/png') });
  };
  const blend = () => {
    if (!ops.applyFilter(s, 'seamless', 1)) app.toast('warn', 'Pick a picture or painted layer first', 'Blending works on one layer at a time. Designs from the library already repeat without seams.');
    else check();
  };
  return (
    <div className="space-y-1.5 border-t border-line pt-3" data-testid="tile-check">
      <div className="text-[11px] font-semibold text-mute">Tile seams</div>
      <div className="text-[11px] text-dim">A camo repeats over the weapon. Check that the edges of the tile meet without a line, especially for photos and your own images.</div>
      <div className="flex gap-1.5">
        <Button small icon="grid" onClick={check} data-testid="tile-check-run">Check the seams</Button>
        <Button small onClick={blend} data-testid="tile-blend" title="Cross-fades the edges of the selected layer with its middle, so it repeats without a line">Blend the edges</Button>
      </div>
      {r && (
        <div className="flex gap-2">
          <img src={r.url} alt="The tile repeated 3×3" className="h-24 w-24 shrink-0 rounded border border-line" style={{ imageRendering: 'pixelated' }} />
          <div className={cx('text-[11px]', r.report.verdict === 'seamless' ? 'text-ok' : 'text-warn')} data-testid="tile-verdict">
            {SEAM_TEXT[r.report.verdict]}
            {r.report.verdict !== 'seamless' && <div className="mt-1 text-dim">The edges differ {r.report.ratio.toFixed(1)}× more than neighbouring pixels inside the tile.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

export function PreviewPanel({ s }: { s: DocSession }) {
  useSessionTick(s, ['history']);
  const view = useView();
  const app = useApp();
  const scene = useModel((m) => m.scene);
  const binding = useModel((m) => m.binding);
  const held = useRef(false);
  const release = () => {
    if (!held.current) return;
    held.current = false;
    s.redo();
  };
  const holdBefore = {
    onPointerDown: () => { if (s.history.canUndo && !held.current) { held.current = true; s.undo(); } },
    onPointerUp: release,
    onPointerLeave: release,
    onPointerCancel: release,
  };
  const LIGHT: { id: RenderMode; label: string; title: string }[] = [
    { id: 'authentic', label: 'Game lighting', title: 'Close to how MW2 lights weapons' },
    { id: 'studio', label: 'Studio', title: 'Soft, even light to judge colours' },
    { id: 'albedo', label: 'Flat colours', title: 'The texture without lighting' },
  ];
  return (
    <div className="flex h-full flex-col" data-testid="preview-panel">
      <PanelTitle title="Preview" hint="Look at your work from every side before putting it in the game." />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <div>
          <div className="mb-1 text-[11px] font-semibold text-mute">Camera</div>
          <div className="grid grid-cols-4 gap-1">
            {CAMERA_PRESETS.map((p) => (
              <button key={p.id} disabled={!scene} onClick={() => applyCameraPreset(p.id)} data-testid={`camera-${p.id}`} className="rounded border border-line px-1 py-1.5 text-[11px] text-mute hover:border-line2 hover:text-fg disabled:opacity-40">{p.label}</button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-1">
          <ViewButton icon="person" label="First person" active={view.firstPerson} onClick={() => view.set({ firstPerson: !view.firstPerson })} testId="preview-first-person" title="How the weapon sits in your view (static: weapon animations are not available)" />
          <ViewButton icon="rotate" label="Turntable" active={view.autoRotate} onClick={() => view.set({ autoRotate: !view.autoRotate })} testId="preview-turntable" />
          <ViewButton icon="split" label="Before / after" active={view.compare} onClick={() => view.set({ compare: !view.compare })} testId="preview-compare" title="Drag the line on the weapon: left is the game's original, right is yours" />
        </div>
        {view.firstPerson && <Note>Static first-person framing. Weapon animations and the in-game field of view setting are not simulated.</Note>}
        <Button icon="history" className="w-full" disabled={!s.history.canUndo} {...holdBefore} title="Hold the button to see the weapon before your last change">Hold to see before the last change</Button>
        <div>
          <div className="mb-1 text-[11px] font-semibold text-mute">Lighting</div>
          <div className="grid grid-cols-3 gap-1">
            {LIGHT.map((m) => <button key={m.id} title={m.title} onClick={() => view.set({ renderMode: m.id })} className={cx('rounded border px-1 py-1.5 text-[11px]', view.renderMode === m.id ? 'border-accent bg-accent/15' : 'border-line text-mute hover:text-fg')}>{m.label}</button>)}
          </div>
          <Slider label="Brightness" value={view.exposure} min={0.3} max={2.5} step={0.05} onChange={(v) => view.set({ exposure: v })} />
        </div>
        {s.doc.kind === 'camo' && <TileCheck s={s} />}
        <div className="space-y-1.5 border-t border-line pt-3">
          <Button variant="primary" icon="camera" className="w-full" onClick={() => app.openDialog('showcase')} data-testid="open-showcase">Take a picture</Button>
          <div className="text-[11px] text-dim">Showcase pictures use poses and backgrounds for sharing; they are made from this preview, not from the game.</div>
        </div>
        {binding?.generic && <Note tone="warn">This preview uses a stand-in rifle because no game model is available. Shapes differ from the real weapon.</Note>}
      </div>
    </div>
  );
}

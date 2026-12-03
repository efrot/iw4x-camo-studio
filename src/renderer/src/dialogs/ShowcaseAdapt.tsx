/** Showcase renders (PNG / GIF / WebM) and cross-weapon adaptation. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import type { PixelBuffer } from '@shared/document/composite';
import { buildChannelMaps } from '@shared/export/textures';
import { componentLabel } from '@shared/game/parsers';
import type { WeaponEntry } from '@shared/types';
import { api, errorMessage } from '../lib/api';
import { useApp, useDocs, useView } from '../state/app';
import { bakeFor, bindModel, useModel } from '../state/model';
import { compute } from '../engine/compute';
import { loadGameModel } from '../engine/models';
import { loadGameImage, bufferToDataUrl } from '../engine/images';
import { createDocument, newSkinDocument } from '../engine/docs';
import * as ops from '../engine/layerOps';
import { Button, Empty, Modal, Progress, Select, Toggle } from '../ui/kit';
import { Icon } from '../ui/icons';

const RESOLUTIONS = [
  { value: '1280x720', label: '1280 × 720' },
  { value: '1920x1080', label: '1920 × 1080 (Full HD)' },
  { value: '2560x1440', label: '2560 × 1440' },
  { value: '3840x2160', label: '3840 × 2160 (4K)' },
  { value: '1080x1080', label: '1080 × 1080 (square)' },
  { value: '1080x1920', label: '1080 × 1920 (vertical)' },
];

const PRESETS: { id: string; label: string; az: number; el: number; dist: number; fp?: boolean }[] = [
  { id: 'hero', label: 'Hero ¾', az: 25, el: 14, dist: 1.1 },
  { id: 'side', label: 'Side', az: 0, el: 2, dist: 1.08 },
  { id: 'other', label: 'Other side', az: 180, el: 2, dist: 1.08 },
  { id: 'top', label: 'Top down', az: 0, el: 80, dist: 1.1 },
  { id: 'low', label: 'Low angle', az: 35, el: -12, dist: 1.1 },
  { id: 'front', label: 'Muzzle', az: 75, el: 8, dist: 1.15 },
  { id: 'current', label: 'Current view', az: 0, el: 0, dist: 0 },
  { id: 'fp', label: 'First person', az: 0, el: 0, dist: 0, fp: true },
];

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function toCanvas(b: PixelBuffer, canvas: HTMLCanvasElement): void {
  canvas.width = b.width;
  canvas.height = b.height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(b.data), b.width, b.height), 0, 0);
}

export function ShowcaseDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const s = useDocs((d) => d.active());
  const scene = useModel((m) => m.scene);
  const binding = useModel((m) => m.binding);
  const view = useView();
  const [res, setRes] = useState('1920x1080');
  const [preset, setPreset] = useState('hero');
  const [transparent, setTransparent] = useState(false);
  const [frames, setFrames] = useState(48);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [preview, setPreview] = useState<string | null>(null);
  const restore = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!scene) return;
    restore.current = scene.snapshotView();
    return () => restore.current?.();
  }, [scene]);

  const [W, H] = res.split('x').map(Number);
  const stem = (s?.doc.name ?? 'showcase').replace(/[^A-Za-z0-9_-]+/g, '_');

  const applyPreset = () => {
    if (!scene) return;
    const p = PRESETS.find((x) => x.id === preset)!;
    scene.autoRotate = false;
    if (p.fp) scene.setFirstPerson(true);
    else if (p.id !== 'current') scene.setOrbit(p.az, p.el, p.dist, W / H);
    else restore.current?.();
  };

  const still = async () => {
    if (!scene) return;
    setBusy('PNG');
    try {
      applyPreset();
      await wait(30);
      const img = scene.renderImage(W, H, transparent);
      setPreview(bufferToDataUrl(img, 480));
      const bytes = await compute.png(img);
      const where = await api.files.save({ title: 'Save render', defaultName: `${stem}_${preset}.png`, filters: [{ name: 'PNG', extensions: ['png'] }], bytes });
      if (where) app.toast('ok', 'Render saved', where);
    } catch (e) {
      app.toast('err', 'Render failed', errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  /** Renders a turntable: the model turns 360° around its vertical axis. */
  const turntable = async (each: (img: PixelBuffer, i: number) => Promise<void> | void, w: number, h: number) => {
    if (!scene) return;
    const p = PRESETS.find((x) => x.id === preset)!;
    // sphere fit: the model turns, so its projected size changes from frame to frame
    if (p.fp || p.id === 'current') scene.setOrbit(25, 12, 0.9, w / h, 'sphere');
    else scene.setOrbit(p.az, p.el, 0.9, w / h, 'sphere');
    const base = scene.root.rotation.y;
    for (let i = 0; i < frames; i++) {
      scene.root.rotation.y = base + (i / frames) * Math.PI * 2;
      await each(scene.renderImage(w, h, false), i);
      setProgress((i + 1) / frames);
      if (i % 4 === 0) await wait(0);
    }
    scene.root.rotation.y = base;
  };

  const gif = async () => {
    setBusy('GIF');
    setProgress(0);
    try {
      const gw = Math.min(W, 640), gh = Math.round((gw * H) / W);
      const enc = GIFEncoder();
      await turntable((img, i) => {
        const palette = quantize(img.data, 256);
        enc.writeFrame(applyPalette(img.data, palette), img.width, img.height, { palette, delay: Math.round(2400 / frames), repeat: i === 0 ? 0 : undefined });
        if (i === 0) setPreview(bufferToDataUrl(img, 480));
      }, gw, gh);
      enc.finish();
      const where = await api.files.save({ title: 'Save turntable GIF', defaultName: `${stem}_turntable.gif`, filters: [{ name: 'GIF', extensions: ['gif'] }], bytes: enc.bytes() });
      if (where) app.toast('ok', 'GIF saved', where);
    } catch (e) {
      app.toast('err', 'GIF failed', errorMessage(e));
    } finally {
      setBusy(null);
      restore.current?.();
    }
  };

  const video = async () => {
    setBusy('video');
    setProgress(0);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const stream = canvas.captureStream(0);
      const track = stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
      const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm';
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: Math.min(40e6, W * H * 12) });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
      rec.start();
      await turntable(async (img, i) => {
        toCanvas(img, canvas);
        track.requestFrame?.();
        if (i === 0) setPreview(bufferToDataUrl(img, 480));
        await wait(1000 / 30);
      }, W, H);
      rec.stop();
      await stopped;
      const bytes = new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer());
      const where = await api.files.save({ title: 'Save turntable video', defaultName: `${stem}_turntable.webm`, filters: [{ name: 'WebM video', extensions: ['webm'] }], bytes });
      if (where) app.toast('ok', 'Video saved', where);
    } catch (e) {
      app.toast('err', 'Video failed', errorMessage(e));
    } finally {
      setBusy(null);
      restore.current?.();
    }
  };

  return (
    <Modal title="Showcase render" icon="camera" onClose={onClose} width={640} testId="showcase-dialog"
      footer={<><span className="mr-auto text-[11px] text-dim">Uses the current render mode ({view.renderMode}) and camo slot.</span><Button variant="ghost" onClick={onClose}>Close</Button></>}>
      {!scene || !binding ? <Empty icon="cube" title="No 3D preview">Open a document with the 3D view visible.</Empty> : (
        <div className="space-y-3">
          <div className="grid grid-cols-4 gap-1">
            {PRESETS.map((p) => (
              <Button key={p.id} small variant={preset === p.id ? 'primary' : 'subtle'} onClick={() => setPreset(p.id)}>{p.label}</Button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Select label="Resolution" value={res} onChange={setRes} options={RESOLUTIONS} />
            <Toggle label="Transparent background (PNG)" checked={transparent} onChange={setTransparent} />
            <Select label="Turntable" value={String(frames)} onChange={(v) => setFrames(+v)} options={[{ value: '24', label: '24 frames' }, { value: '48', label: '48 frames' }, { value: '72', label: '72 frames (smooth)' }]} />
          </div>
          <div className="flex gap-2">
            <Button variant="primary" icon="camera" disabled={!!busy} onClick={() => void still()} data-testid="render-png">Render PNG</Button>
            <Button icon="refresh" disabled={!!busy} onClick={() => void gif()}>Turntable GIF</Button>
            <Button icon="film" disabled={!!busy} onClick={() => void video()}>Turntable video (WebM)</Button>
            <Button variant="ghost" disabled={!!busy} onClick={applyPreset}>Preview angle</Button>
          </div>
          {busy && busy !== 'PNG' && <Progress value={progress} label={`Rendering ${busy}… ${Math.round(progress * 100)}%`} />}
          {preview && <img src={preview} alt="Render preview" className="mx-auto max-h-60 rounded border border-line" />}
          {binding.generic && <div className="flex gap-1.5 text-[11px] text-warn"><Icon name="warn" size={12} className="mt-0.5" />This is the generic preview model, not a game weapon.</div>}
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- cross-weapon adaptation

function colorMapsOf(w: WeaponEntry): string[] {
  const out: string[] = [];
  for (const m of w.materials) for (const t of m.textures) if (t.semantic === 'colorMap' && !out.includes(t.image)) out.push(t.image);
  if (w.primaryColorMap) out.sort((a, b) => Number(b === w.primaryColorMap) - Number(a === w.primaryColorMap));
  return out;
}

export function AdaptDialog({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const s = useDocs((d) => d.active());
  const binding = useModel((m) => m.binding);
  const weapons = useMemo(() => (app.index?.weapons ?? []).filter((w) => w.id !== s?.doc.target.weaponId && colorMapsOf(w).length), [app.index, s]);
  const [targetId, setTargetId] = useState(weapons[0]?.id ?? '');
  const target = weapons.find((w) => w.id === targetId) ?? null;
  const [image, setImage] = useState('');
  const [mode, setMode] = useState<'component' | 'whole'>('component');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setImage(target ? colorMapsOf(target)[0] ?? '' : ''), [target]);

  if (!s) return null;
  if (s.doc.kind === 'camo')
    return (
      <Modal title="Adapt to another weapon" icon="weapon" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
        <div className="space-y-2 text-[12px]">
          <p>This document is a camo <b>tile</b>. The game repeats the same tile on every weapon that uses the slot, scaled by each weapon's own detailScale, so it already fits every weapon without adapting.</p>
          <p className="text-mute">To preview it on another weapon, open that weapon from the library and choose the same camo slot, or switch the preview weapon in Document settings.</p>
        </div>
      </Modal>
    );

  const run = async () => {
    if (!target || !image || !binding) return;
    setError(null);
    try {
      setBusy('Reading the source model…');
      const srcBake = bakeFor(binding, s.doc.width, s.doc.height);
      const srcTex = buildChannelMaps(s.doc, s.store).color as PixelBuffer;
      setBusy(`Loading ${target.viewModel}…`);
      const model = await loadGameModel(target.viewModel);
      const orig = await loadGameImage(image);
      if (!orig) throw new Error(`${image} could not be read from the game.`);
      const W = orig.buffer.width, H = orig.buffer.height;
      const fake = createDocument('skin', W, H, 'adapt', { weaponId: target.id, image });
      const dstBinding = bindModel(model, target, fake, target.viewModel, false);
      setBusy('Mapping surfaces…');
      const dstBake = bakeFor(dstBinding, W, H);
      const labels = (names: string[]) => names.map((j) => componentLabel(j, ''));
      const r = await compute.transfer({ bake: srcBake, jointLabels: labels(binding.model.jointNames) }, srcTex, { bake: dstBake, jointLabels: labels(model.jointNames) }, mode);
      setBusy('Creating the document…');
      const ns = await newSkinDocument({ weapon: target, image, includeSpec: false, name: `${s.doc.name} → ${target.displayName}` });
      ops.addImageLayer(ns, r.buffer, `Adapted from ${s.doc.target.weaponName ?? s.doc.name}`, { fit: 'none' });
      const total = r.matched + r.fallback;
      ns.importNotes = [
        `Adapted from “${s.doc.name}” (${s.doc.target.weaponName ?? 'unknown weapon'}) by matching surface positions${mode === 'component' ? ' per weapon component' : ''}.`,
        `${total ? Math.round((r.matched / total) * 100) : 0}% of texels matched a same-named component; the rest used the nearest surface point. Review seams and decals, which may need repositioning.`,
      ];
      app.toast('ok', 'Adapted', `${target.displayName}: new document opened`);
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal title="Adapt to another weapon" icon="weapon" onClose={onClose} width={560} testId="adapt-dialog"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!!busy || !target || !image || !binding || binding.generic} onClick={() => void run()}>Adapt</Button></>}>
      <div className="space-y-3">
        <p className="text-[12px] text-mute">Re-maps this texture onto another weapon's UV layout by matching points on the two 3D models (magazine to magazine, barrel to barrel) instead of stretching the image. The result opens as a new document; this one is not changed.</p>
        {!app.index ? <div className="text-warn">Needs the weapon database (game install).</div> : (
          <>
            <Select label="Target weapon" value={targetId} onChange={setTargetId} options={weapons.map((w) => ({ value: w.id, label: `${w.displayName} (${w.weaponFile})` }))} />
            {target && <Select label="Target texture" value={image} onChange={setImage} options={colorMapsOf(target).map((i) => ({ value: i, label: i }))} />}
            <Select label="Matching" value={mode} onChange={setMode} options={[{ value: 'component', label: 'Per component (recommended)' }, { value: 'whole', label: 'Whole weapon by shape' }]} />
            {binding?.generic && <div className="text-[12px] text-warn">The source is shown on the generic model; open it on its real weapon first.</div>}
          </>
        )}
        {busy && <Progress value={-1} label={busy} />}
        {error && <div className="rounded border border-err/40 bg-err/10 p-2 text-err">{error}</div>}
      </div>
    </Modal>
  );
}

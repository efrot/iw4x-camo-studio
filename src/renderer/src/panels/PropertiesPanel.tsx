/** Settings of the active layer: transform, adjustment/fill/text/shape/decal parameters, effects, mask. */
import { useEffect, useState } from 'react';
import type { DocSession } from '../engine/session';
import type { Adjustment, DecalSpec, FillSpec, Layer, LayerEffects, ShapeSpec, TextSpec } from '@shared/document/model';
import { BLEND_MODES } from '@shared/document/model';
import { ADJUSTMENT_LABELS } from '@shared/document/adjustments';
import * as ops from '../engine/layerOps';
import { useSessionTick } from '../engine/hooks';
import { useGenerator } from '../state/generator';
import { useTools, useUi } from '../state/app';
import { Button, ColorInput, Empty, Section, Select, Slider, Toggle } from '../ui/kit';
import type { ProceduralSpec } from '@shared/document/model';
import { listFonts } from '../engine/text';

function AdjustmentEditor({ s, l }: { s: DocSession; l: Extract<Layer, { type: 'adjustment' }> }) {
  const a = l.adjustment;
  const live = (fn: (x: Adjustment) => void) => ops.previewLayer(s, l.id, (x) => { if (x.type === 'adjustment') fn(x.adjustment); });
  const commit = (fn: (x: Adjustment) => void) => ops.commitLayerPreview(s, l.id, (x) => { if (x.type === 'adjustment') fn(x.adjustment); }, `Edit ${ADJUSTMENT_LABELS[a.kind]}`);
  const num = (label: string, get: (x: Adjustment) => number, setv: (x: Adjustment, v: number) => void, min: number, max: number, step = 1) => (
    <Slider label={label} value={get(a)} min={min} max={max} step={step} onChange={(v) => live((x) => setv(x, v))} onCommit={(v) => commit((x) => setv(x, v))} />
  );
  switch (a.kind) {
    case 'hueSaturation':
      return (
        <>
          {num('Hue', (x) => (x as typeof a).hue, (x, v) => ((x as typeof a).hue = v), -180, 180)}
          {num('Saturation', (x) => (x as typeof a).saturation, (x, v) => ((x as typeof a).saturation = v), -100, 100)}
          {num('Lightness', (x) => (x as typeof a).lightness, (x, v) => ((x as typeof a).lightness = v), -100, 100)}
          <Toggle label="Colorize" checked={a.colorize} onChange={(v) => commit((x) => ((x as typeof a).colorize = v))} />
        </>
      );
    case 'brightnessContrast':
      return (
        <>
          {num('Brightness', (x) => (x as typeof a).brightness, (x, v) => ((x as typeof a).brightness = v), -150, 150)}
          {num('Contrast', (x) => (x as typeof a).contrast, (x, v) => ((x as typeof a).contrast = v), -100, 100)}
        </>
      );
    case 'levels':
      return (
        <>
          {num('Input black', (x) => (x as typeof a).inBlack, (x, v) => ((x as typeof a).inBlack = v), 0, 253)}
          {num('Input white', (x) => (x as typeof a).inWhite, (x, v) => ((x as typeof a).inWhite = v), 2, 255)}
          {num('Gamma', (x) => (x as typeof a).gamma, (x, v) => ((x as typeof a).gamma = v), 0.1, 9.99, 0.01)}
          {num('Output black', (x) => (x as typeof a).outBlack, (x, v) => ((x as typeof a).outBlack = v), 0, 255)}
          {num('Output white', (x) => (x as typeof a).outWhite, (x, v) => ((x as typeof a).outWhite = v), 0, 255)}
        </>
      );
    case 'curves':
      return <CurvesEditor points={a.points} onLive={(p) => live((x) => ((x as typeof a).points = p))} onCommit={(p) => commit((x) => ((x as typeof a).points = p))} />;
    case 'colorBalance': {
      const tone = (key: 'shadows' | 'midtones' | 'highlights') => (
        <div key={key} className="space-y-1">
          <div className="text-[11px] uppercase text-dim">{key}</div>
          {(['Cyan–Red', 'Magenta–Green', 'Yellow–Blue'] as const).map((lbl, i) =>
            num(lbl, (x) => (x as typeof a)[key][i], (x, v) => { const arr = [...(x as typeof a)[key]] as [number, number, number]; arr[i] = v; (x as typeof a)[key] = arr; }, -100, 100),
          )}
        </div>
      );
      return <>{tone('shadows')}{tone('midtones')}{tone('highlights')}</>;
    }
    case 'gradientMap':
      return <StopsEditor stops={a.stops} onChange={(st) => commit((x) => ((x as typeof a).stops = st))} />;
    case 'threshold':
      return num('Level', (x) => (x as typeof a).level, (x, v) => ((x as typeof a).level = v), 0, 255);
    case 'posterize':
      return num('Levels', (x) => (x as typeof a).levels, (x, v) => ((x as typeof a).levels = v), 2, 32);
    case 'selectiveColor':
      return (
        <>
          <ColorInput label="Replace" value={a.from} onChange={(v) => commit((x) => ((x as typeof a).from = v))} />
          <ColorInput label="With" value={a.to} onChange={(v) => commit((x) => ((x as typeof a).to = v))} />
          {num('Tolerance', (x) => (x as typeof a).tolerance, (x, v) => ((x as typeof a).tolerance = v), 1, 150)}
          {num('Softness', (x) => (x as typeof a).softness, (x, v) => ((x as typeof a).softness = v), 0, 100)}
        </>
      );
    case 'vibrance':
      return num('Amount', (x) => (x as typeof a).amount, (x, v) => ((x as typeof a).amount = v), -100, 100);
    default:
      return <div className="text-mute">No settings.</div>;
  }
}

function CurvesEditor({ points, onLive, onCommit }: { points: [number, number][]; onLive: (p: [number, number][]) => void; onCommit: (p: [number, number][]) => void }) {
  const [pts, setPts] = useState(points);
  const [drag, setDrag] = useState<number | null>(null);
  useEffect(() => setPts(points), [points]);
  const S = 200;
  const toLocal = (e: React.PointerEvent): [number, number] => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    return [Math.max(0, Math.min(255, ((e.clientX - r.left) / r.width) * 255)), Math.max(0, Math.min(255, 255 - ((e.clientY - r.top) / r.height) * 255))];
  };
  const sorted = [...pts].sort((a, b) => a[0] - b[0]);
  const path = sorted.map((p, i) => `${i ? 'L' : 'M'}${(p[0] / 255) * S},${S - (p[1] / 255) * S}`).join(' ');
  return (
    <div className="space-y-1">
      <svg viewBox={`0 0 ${S} ${S}`} className="w-full rounded border border-line bg-bg" style={{ aspectRatio: '1' }}
        onPointerDown={(e) => {
          const p = toLocal(e);
          let idx = pts.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 12);
          if (idx < 0) {
            const next = [...pts, [Math.round(p[0]), Math.round(p[1])] as [number, number]];
            setPts(next);
            idx = next.length - 1;
          }
          (e.currentTarget as Element).setPointerCapture(e.pointerId);
          setDrag(idx);
        }}
        onPointerMove={(e) => {
          if (drag === null) return;
          const p = toLocal(e);
          const next = pts.map((q, i) => (i === drag ? [Math.round(p[0]), Math.round(p[1])] as [number, number] : q));
          setPts(next);
          onLive(next);
        }}
        onPointerUp={() => { if (drag !== null) onCommit(pts); setDrag(null); }}
        onDoubleClick={(e) => {
          const p = toLocal(e as unknown as React.PointerEvent);
          const idx = pts.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 12);
          if (idx > 0 && pts.length > 2) { const next = pts.filter((_, i) => i !== idx); setPts(next); onCommit(next); }
        }}>
        {[0.25, 0.5, 0.75].map((f) => <g key={f} stroke="#2c2f35"><line x1={f * S} y1={0} x2={f * S} y2={S} /><line x1={0} y1={f * S} x2={S} y2={f * S} /></g>)}
        <line x1={0} y1={S} x2={S} y2={0} stroke="#3a3e45" strokeDasharray="3 3" />
        <path d={path} fill="none" stroke="#ff7a1a" strokeWidth={2} />
        {pts.map((p, i) => <circle key={i} cx={(p[0] / 255) * S} cy={S - (p[1] / 255) * S} r={4} fill={i === drag ? '#ff7a1a' : '#dcdee3'} />)}
      </svg>
      <div className="text-[11px] text-dim">Click to add a point, drag to move, double-click to remove.</div>
    </div>
  );
}

function StopsEditor({ stops, onChange }: { stops: { pos: number; color: string }[]; onChange: (s: { pos: number; color: string }[]) => void }) {
  return (
    <div className="space-y-1">
      <div className="h-4 rounded border border-line" style={{ background: `linear-gradient(90deg, ${[...stops].sort((a, b) => a.pos - b.pos).map((s) => `${s.color} ${s.pos * 100}%`).join(', ')})` }} />
      {stops.map((st, i) => (
        <div key={i} className="flex items-center gap-1">
          <ColorInput value={st.color} compact onChange={(v) => onChange(stops.map((x, k) => (k === i ? { ...x, color: v } : x)))} />
          <div className="flex-1"><Slider value={Math.round(st.pos * 100)} min={0} max={100} unit="%" onChange={() => undefined} onCommit={(v) => onChange(stops.map((x, k) => (k === i ? { ...x, pos: v / 100 } : x)))} /></div>
          <button className="text-dim hover:text-err" disabled={stops.length <= 2} onClick={() => onChange(stops.filter((_, k) => k !== i))} title="Remove stop">×</button>
        </div>
      ))}
      <Button small onClick={() => onChange([...stops, { pos: 0.5, color: '#808080' }])}>Add stop</Button>
    </div>
  );
}

function FillEditor({ s, l }: { s: DocSession; l: Extract<Layer, { type: 'fill' }> }) {
  const f = l.fill;
  const set = (nf: FillSpec) => s.updateLayer(l.id, (x) => { if (x.type === 'fill') x.fill = nf; }, 'Edit fill');
  return (
    <>
      <Select label="Type" value={f.kind} onChange={(k) => set(k === 'solid' ? { kind: 'solid', color: f.kind === 'solid' ? f.color : f.stops[0]?.color ?? '#808080' } : { kind: 'gradient', angle: 90, radial: false, stops: [{ pos: 0, color: f.kind === 'solid' ? f.color : '#000' }, { pos: 1, color: '#ffffff' }] })} options={[{ value: 'solid', label: 'Solid colour' }, { value: 'gradient', label: 'Gradient' }]} />
      {f.kind === 'solid' ? (
        <ColorInput label="Colour" value={f.color} onChange={(v) => set({ kind: 'solid', color: v })} />
      ) : (
        <>
          <Slider label="Angle" value={f.angle} min={0} max={360} unit="°" onChange={() => undefined} onCommit={(v) => set({ ...f, angle: v })} />
          <Toggle label="Radial" checked={f.radial} onChange={(v) => set({ ...f, radial: v })} />
          <StopsEditor stops={f.stops} onChange={(st) => set({ ...f, stops: st })} />
        </>
      )}
    </>
  );
}

function useDraft<T>(v: T, key: string): [T, (p: Partial<T>) => void] {
  const [d, setD] = useState(v);
  useEffect(() => setD(v), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return [d, (p) => setD((o) => ({ ...o, ...p }))];
}

function TextEditor({ s, l }: { s: DocSession; l: Extract<Layer, { type: 'text' }> }) {
  const [d, setD] = useDraft<TextSpec>(l.text, l.id + JSON.stringify(l.text));
  const [fonts, setFonts] = useState<string[]>([]);
  useEffect(() => void listFonts().then(setFonts), []);
  const commit = (p: Partial<TextSpec>) => ops.updateText(s, l.id, p);
  return (
    <>
      <textarea className="h-16 w-full resize-y" value={d.text} onChange={(e) => setD({ text: e.target.value })} onBlur={() => d.text !== l.text.text && commit({ text: d.text })} data-testid="text-content" />
      <label className="flex items-center gap-2">
        <span className="w-24 shrink-0 text-mute">Font</span>
        <input list="font-list" className="flex-1" value={d.font} onChange={(e) => setD({ font: e.target.value })} onBlur={() => commit({ font: d.font })} />
        <datalist id="font-list">{fonts.map((f) => <option key={f} value={f} />)}</datalist>
      </label>
      <Slider label="Size" value={d.size} min={4} max={1024} onChange={(v) => setD({ size: v })} onCommit={(v) => commit({ size: v })} />
      <Slider label="Weight" value={d.weight} min={100} max={900} step={100} onChange={(v) => setD({ weight: v })} onCommit={(v) => commit({ weight: v })} />
      <Slider label="Spacing" value={d.letterSpacing} min={-20} max={100} onChange={(v) => setD({ letterSpacing: v })} onCommit={(v) => commit({ letterSpacing: v })} />
      <Slider label="Rotation" value={d.rotation} min={-180} max={180} unit="°" onChange={(v) => setD({ rotation: v })} onCommit={(v) => commit({ rotation: v })} />
      <Toggle label="Italic" checked={d.italic} onChange={(v) => commit({ italic: v })} />
      <Select label="Align" value={d.align} onChange={(v) => commit({ align: v })} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }]} />
      <ColorInput label="Colour" value={d.color} onChange={(v) => commit({ color: v })} />
      <ColorInput label="Outline" value={d.outlineColor ?? '#000000'} onChange={(v) => commit({ outlineColor: v })} />
      <Slider label="Outline width" value={d.outlineWidth ?? 0} min={0} max={40} onChange={(v) => setD({ outlineWidth: v })} onCommit={(v) => commit({ outlineWidth: v })} />
    </>
  );
}

function ShapeEditor({ s, l }: { s: DocSession; l: Extract<Layer, { type: 'shape' }> }) {
  const [d, setD] = useDraft<ShapeSpec>(l.shape, l.id + JSON.stringify(l.shape));
  const commit = (p: Partial<ShapeSpec>) => ops.updateShape(s, l.id, p);
  return (
    <>
      <Select label="Shape" value={d.kind} onChange={(v) => commit({ kind: v })} options={[{ value: 'rect', label: 'Rectangle' }, { value: 'ellipse', label: 'Ellipse' }, { value: 'line', label: 'Line' }, { value: 'polygon', label: 'Polygon' }, { value: 'star', label: 'Star' }]} />
      <Slider label="Width" value={d.w} min={-4096} max={4096} onChange={(v) => setD({ w: v })} onCommit={(v) => commit({ w: v })} />
      <Slider label="Height" value={d.h} min={-4096} max={4096} onChange={(v) => setD({ h: v })} onCommit={(v) => commit({ h: v })} />
      <Slider label="Rotation" value={d.rotation} min={-180} max={180} unit="°" onChange={(v) => setD({ rotation: v })} onCommit={(v) => commit({ rotation: v })} />
      {(d.kind === 'polygon' || d.kind === 'star') && <Slider label="Points" value={d.sides} min={3} max={16} onChange={(v) => setD({ sides: v })} onCommit={(v) => commit({ sides: v })} />}
      {d.kind === 'rect' && <Slider label="Corner radius" value={d.radius} min={0} max={512} onChange={(v) => setD({ radius: v })} onCommit={(v) => commit({ radius: v })} />}
      <Toggle label="Fill" checked={!!d.fill} onChange={(v) => commit({ fill: v ? useTools.getState().primary : null })} />
      {d.fill && <ColorInput label="Fill colour" value={d.fill} onChange={(v) => commit({ fill: v })} />}
      <Toggle label="Stroke" checked={!!d.stroke} onChange={(v) => commit({ stroke: v ? useTools.getState().secondary : null })} />
      {d.stroke && (
        <>
          <ColorInput label="Stroke colour" value={d.stroke} onChange={(v) => commit({ stroke: v })} />
          <Slider label="Stroke width" value={d.strokeWidth} min={1} max={128} onChange={(v) => setD({ strokeWidth: v })} onCommit={(v) => commit({ strokeWidth: v })} />
        </>
      )}
    </>
  );
}

function DecalEditor({ s, l }: { s: DocSession; l: Extract<Layer, { type: 'decal' }> }) {
  const [d, setD] = useDraft<DecalSpec>(l.decal, l.id + JSON.stringify(l.decal));
  const commit = (p: Partial<DecalSpec>) => ops.updateDecal(s, l.id, p);
  return (
    <>
      <Slider label="X" value={d.x} min={-s.doc.width} max={s.doc.width * 2} onChange={(v) => setD({ x: v })} onCommit={(v) => commit({ x: v })} />
      <Slider label="Y" value={d.y} min={-s.doc.height} max={s.doc.height * 2} onChange={(v) => setD({ y: v })} onCommit={(v) => commit({ y: v })} />
      <Slider label="Scale" value={d.scale} min={0.01} max={8} step={0.01} onChange={(v) => setD({ scale: v })} onCommit={(v) => commit({ scale: v })} />
      <Slider label="Rotation" value={d.rotation} min={-180} max={180} unit="°" onChange={(v) => setD({ rotation: v })} onCommit={(v) => commit({ rotation: v })} />
      <Toggle label="Mirror horizontally" checked={d.mirrorX} onChange={(v) => commit({ mirrorX: v })} />
      <Toggle label="Mirror vertically" checked={d.mirrorY} onChange={(v) => commit({ mirrorY: v })} />
      <Toggle label="Repeat (tile)" checked={d.repeat.enabled} onChange={(v) => commit({ repeat: { ...d.repeat, enabled: v } })} />
      {d.repeat.enabled && (
        <>
          <Slider label="Gap X" value={d.repeat.spacingX} min={0} max={1024} onChange={(v) => setD({ repeat: { ...d.repeat, spacingX: v } })} onCommit={(v) => commit({ repeat: { ...d.repeat, spacingX: v } })} />
          <Slider label="Gap Y" value={d.repeat.spacingY} min={0} max={1024} onChange={(v) => setD({ repeat: { ...d.repeat, spacingY: v } })} onCommit={(v) => commit({ repeat: { ...d.repeat, spacingY: v } })} />
        </>
      )}
      <ColorInput label="Tint" value={d.tint ?? '#ff7a1a'} onChange={(v) => commit({ tint: v, tintAmount: d.tintAmount || 1 })} />
      <Slider label="Tint amount" value={d.tintAmount} min={0} max={1} step={0.01} onChange={(v) => setD({ tintAmount: v })} onCommit={(v) => commit({ tintAmount: v })} />
      <Toggle label="Outline" checked={!!d.outline} onChange={(v) => commit({ outline: v ? { color: '#000000', width: 3 } : undefined })} />
      {d.outline && (
        <>
          <ColorInput label="Outline colour" value={d.outline.color} onChange={(v) => commit({ outline: { ...d.outline!, color: v } })} />
          <Slider label="Outline width" value={d.outline.width} min={1} max={40} onChange={(v) => setD({ outline: { ...d.outline!, width: v } })} onCommit={(v) => commit({ outline: { ...d.outline!, width: v } })} />
        </>
      )}
    </>
  );
}

function TransformEditor({ s, l }: { s: DocSession; l: Extract<Layer, { type: 'raster' }> }) {
  const t = l.transform ?? { tx: 0, ty: 0, sx: 1, sy: 1, rotation: 0 };
  const live = (p: Partial<typeof t>) => ops.previewLayer(s, l.id, (x) => { if (x.type === 'raster') x.transform = { ...t, ...p }; });
  const commit = (p: Partial<typeof t>) => ops.commitLayerPreview(s, l.id, (x) => { if (x.type === 'raster') x.transform = { ...t, ...p }; }, 'Transform layer');
  return (
    <>
      <Slider label="Offset X" value={t.tx} min={-s.doc.width} max={s.doc.width} onChange={(v) => live({ tx: v })} onCommit={(v) => commit({ tx: v })} />
      <Slider label="Offset Y" value={t.ty} min={-s.doc.height} max={s.doc.height} onChange={(v) => live({ ty: v })} onCommit={(v) => commit({ ty: v })} />
      <Slider label="Scale X" value={t.sx} min={0.05} max={8} step={0.01} onChange={(v) => live({ sx: v })} onCommit={(v) => commit({ sx: v })} />
      <Slider label="Scale Y" value={t.sy} min={0.05} max={8} step={0.01} onChange={(v) => live({ sy: v })} onCommit={(v) => commit({ sy: v })} />
      <Slider label="Rotation" value={t.rotation} min={-180} max={180} step={0.5} unit="°" onChange={(v) => live({ rotation: v })} onCommit={(v) => commit({ rotation: v })} />
      <div className="flex gap-1">
        <Button small onClick={() => s.updateLayer(l.id, (x) => { if (x.type === 'raster') delete x.transform; }, 'Reset transform')}>Reset</Button>
        <Button small onClick={() => commit({ sx: -t.sx })}>Flip H</Button>
        <Button small onClick={() => commit({ sy: -t.sy })}>Flip V</Button>
        <Button small onClick={() => ops.rasterizeLayer(s, l.id)} title="Bake the transform into the pixels">Apply</Button>
      </div>
    </>
  );
}

function EffectsEditor({ s, l }: { s: DocSession; l: Layer }) {
  const fx: LayerEffects = l.effects ?? {};
  const setFx = (p: Partial<LayerEffects>) => s.updateLayer(l.id, (x) => { x.effects = { ...(x.effects ?? {}), ...p }; }, 'Layer effects');
  const live = (p: Partial<LayerEffects>) => ops.previewLayer(s, l.id, (x) => { x.effects = { ...(x.effects ?? {}), ...p }; });
  const commit = (p: Partial<LayerEffects>) => ops.commitLayerPreview(s, l.id, (x) => { x.effects = { ...(x.effects ?? {}), ...p }; }, 'Layer effects');
  const stroke = fx.stroke ?? { enabled: false, size: 3, color: '#000000', opacity: 1, position: 'outside' as const };
  const shadow = fx.dropShadow ?? { enabled: false, color: '#000000', opacity: 0.6, distance: 6, angle: 135, size: 6 };
  const glow = fx.outerGlow ?? { enabled: false, color: '#ff7a1a', opacity: 0.7, size: 10 };
  const overlay = fx.colorOverlay ?? { enabled: false, color: '#ff7a1a', opacity: 1, blend: 'normal' as const };
  return (
    <>
      <Toggle label="Stroke" checked={stroke.enabled} onChange={(v) => setFx({ stroke: { ...stroke, enabled: v } })} />
      {stroke.enabled && (
        <div className="space-y-1 pl-3">
          <Slider label="Size" value={stroke.size} min={1} max={64} onChange={(v) => live({ stroke: { ...stroke, size: v } })} onCommit={(v) => commit({ stroke: { ...stroke, size: v } })} />
          <ColorInput label="Colour" value={stroke.color} onChange={(v) => setFx({ stroke: { ...stroke, color: v } })} />
          <Select label="Position" value={stroke.position} onChange={(v) => setFx({ stroke: { ...stroke, position: v } })} options={[{ value: 'outside', label: 'Outside' }, { value: 'center', label: 'Centre' }, { value: 'inside', label: 'Inside' }]} />
          <Slider label="Opacity" value={stroke.opacity} min={0} max={1} step={0.01} onChange={(v) => live({ stroke: { ...stroke, opacity: v } })} onCommit={(v) => commit({ stroke: { ...stroke, opacity: v } })} />
        </div>
      )}
      <Toggle label="Drop shadow" checked={shadow.enabled} onChange={(v) => setFx({ dropShadow: { ...shadow, enabled: v } })} />
      {shadow.enabled && (
        <div className="space-y-1 pl-3">
          <ColorInput label="Colour" value={shadow.color} onChange={(v) => setFx({ dropShadow: { ...shadow, color: v } })} />
          <Slider label="Distance" value={shadow.distance} min={0} max={100} onChange={(v) => live({ dropShadow: { ...shadow, distance: v } })} onCommit={(v) => commit({ dropShadow: { ...shadow, distance: v } })} />
          <Slider label="Angle" value={shadow.angle} min={0} max={360} unit="°" onChange={(v) => live({ dropShadow: { ...shadow, angle: v } })} onCommit={(v) => commit({ dropShadow: { ...shadow, angle: v } })} />
          <Slider label="Size" value={shadow.size} min={0} max={64} onChange={(v) => live({ dropShadow: { ...shadow, size: v } })} onCommit={(v) => commit({ dropShadow: { ...shadow, size: v } })} />
          <Slider label="Opacity" value={shadow.opacity} min={0} max={1} step={0.01} onChange={(v) => live({ dropShadow: { ...shadow, opacity: v } })} onCommit={(v) => commit({ dropShadow: { ...shadow, opacity: v } })} />
        </div>
      )}
      <Toggle label="Outer glow" checked={glow.enabled} onChange={(v) => setFx({ outerGlow: { ...glow, enabled: v } })} />
      {glow.enabled && (
        <div className="space-y-1 pl-3">
          <ColorInput label="Colour" value={glow.color} onChange={(v) => setFx({ outerGlow: { ...glow, color: v } })} />
          <Slider label="Size" value={glow.size} min={1} max={100} onChange={(v) => live({ outerGlow: { ...glow, size: v } })} onCommit={(v) => commit({ outerGlow: { ...glow, size: v } })} />
          <Slider label="Opacity" value={glow.opacity} min={0} max={1} step={0.01} onChange={(v) => live({ outerGlow: { ...glow, opacity: v } })} onCommit={(v) => commit({ outerGlow: { ...glow, opacity: v } })} />
        </div>
      )}
      <Toggle label="Colour overlay" checked={overlay.enabled} onChange={(v) => setFx({ colorOverlay: { ...overlay, enabled: v } })} />
      {overlay.enabled && (
        <div className="space-y-1 pl-3">
          <ColorInput label="Colour" value={overlay.color} onChange={(v) => setFx({ colorOverlay: { ...overlay, color: v } })} />
          <Select label="Blend" value={overlay.blend} onChange={(v) => setFx({ colorOverlay: { ...overlay, blend: v } })} options={BLEND_MODES.map((b) => ({ value: b.id, label: b.label }))} />
          <Slider label="Opacity" value={overlay.opacity} min={0} max={1} step={0.01} onChange={(v) => live({ colorOverlay: { ...overlay, opacity: v } })} onCommit={(v) => commit({ colorOverlay: { ...overlay, opacity: v } })} />
        </div>
      )}
    </>
  );
}

const PRESERVED_INFO: Record<string, string> = {
  psdText: 'Photoshop text layer: the original text data is kept and written back when exporting PSD. Edits here change the pixels only.',
  psdTextSpec: 'Photoshop text settings were kept.',
  psdEffects: 'Photoshop layer effects this app cannot render are kept for PSD round trips.',
  psdAdjustment: 'Unsupported Photoshop adjustment: shown as a hidden placeholder and written back unchanged on PSD export.',
  psdSmartObject: 'Smart object: rasterised for editing; the link is not preserved.',
  procedural: 'Generated pattern: the generator settings are stored with the group.',
};

export function PropertiesPanel({ s }: { s: DocSession }) {
  useSessionTick(s);
  const l = s.activeLayer;
  if (!l) return <Empty icon="layers" title="No layer selected">Select a layer in the Layers panel to edit its settings.</Empty>;
  const proc = l.type === 'group' && l.preserved?.procedural ? (l.preserved.procedural as ProceduralSpec) : null;
  return (
    <div className="h-full overflow-y-auto" data-testid="properties-panel">
      <div className="flex items-center gap-2 border-b border-line px-2 py-2">
        <div className="min-w-0 flex-1">
          <div className="truncate font-medium">{l.name}</div>
          <div className="text-[11px] text-dim">{l.type === 'adjustment' ? ADJUSTMENT_LABELS[l.adjustment.kind] : l.type} layer · {s.channel} channel</div>
        </div>
        <Toggle label="Clip" checked={l.clip} onChange={(v) => s.updateLayer(l.id, { clip: v }, 'Toggle clipping')} title="Clip to the layer below" />
      </div>
      {l.type === 'adjustment' && <Section title={ADJUSTMENT_LABELS[l.adjustment.kind]} icon="adjust"><AdjustmentEditor s={s} l={l} /></Section>}
      {l.type === 'fill' && <Section title="Fill" icon="fill"><FillEditor s={s} l={l} /></Section>}
      {l.type === 'text' && <Section title="Text" icon="text"><TextEditor s={s} l={l} /></Section>}
      {l.type === 'shape' && <Section title="Shape" icon="shape"><ShapeEditor s={s} l={l} /></Section>}
      {l.type === 'decal' && <Section title="Decal" icon="decal"><DecalEditor s={s} l={l} /></Section>}
      {l.type === 'raster' && <Section title="Transform" icon="move" defaultOpen={!!l.transform}><TransformEditor s={s} l={l} /></Section>}
      {proc && (
        <Section title="Generated pattern" icon="sparkle">
          <div className="text-[11px] text-mute">{proc.style} · seed {proc.seed} · {proc.space} space</div>
          <Button small icon="sparkle" onClick={() => { useGenerator.getState().loadSpec(proc, l.id); useUi.getState().set({ leftTab: 'generator' }); }}>Edit in generator</Button>
        </Section>
      )}
      {l.type !== 'group' && l.type !== 'adjustment' && <Section title="Effects" icon="fx" defaultOpen={!!l.effects}><EffectsEditor s={s} l={l} /></Section>}
      {l.mask && (
        <Section title="Layer mask" icon="mask">
          <Toggle label="Enabled" checked={l.mask.enabled} onChange={() => ops.toggleMask(s, l.id)} />
          <Toggle label="Paint on mask (Q)" checked={useTools.getState().maskEdit} onChange={(v) => useTools.getState().set({ maskEdit: v })} />
          <div className="flex flex-wrap gap-1">
            <Button small onClick={() => ops.invertMask(s, l.id)}>Invert</Button>
            <Button small onClick={() => ops.applyMask(s, l.id)} disabled={l.type === 'group' || l.type === 'adjustment' || l.type === 'fill'}>Apply</Button>
            <Button small variant="danger" onClick={() => ops.deleteMask(s, l.id)}>Delete</Button>
          </div>
        </Section>
      )}
      {l.preserved && Object.keys(l.preserved).length > 0 && (
        <Section title="Preserved data" icon="info" defaultOpen={false}>
          {Object.keys(l.preserved).map((k) => (
            <div key={k} className="text-[11px] text-mute"><span className="font-mono text-fg">{k}</span>: {PRESERVED_INFO[k] ?? 'Kept unchanged for round trips.'}</div>
          ))}
        </Section>
      )}
      {(l.type === 'raster' || l.type === 'text' || l.type === 'shape' || l.type === 'decal') && (
        <Section title="Filters" icon="wand" defaultOpen={false}>
          <div className="flex flex-wrap gap-1">
            {(Object.keys(ops.FILTER_LABELS) as ops.FilterId[]).map((f) => (
              <Button key={f} small onClick={() => ops.applyFilter(s, f, f === 'blur' ? 3 : 1)}>{ops.FILTER_LABELS[f]}</Button>
            ))}
          </div>
          <div className="text-[11px] text-dim">Filters rasterise live layers and respect the selection. Camo tiles wrap at the edges.</div>
        </Section>
      )}
    </div>
  );
}

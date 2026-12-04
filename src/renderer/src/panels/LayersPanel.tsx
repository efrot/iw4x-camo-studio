/** Layer stack of the current channel: visibility, order (drag & drop), groups, masks, blend, opacity. */
import { useEffect, useRef, useState } from 'react';
import type { DocSession } from '../engine/session';
import type { PixelBuffer } from '@shared/document/composite';
import type { ChannelId, Layer } from '@shared/document/model';
import { BLEND_MODES, findLayer, isPixelLayer } from '@shared/document/model';
import { ADJUSTMENT_LABELS } from '@shared/document/adjustments';
import type { Adjustment } from '@shared/document/model';
import * as ops from '../engine/layerOps';
import { useSessionTick } from '../engine/hooks';
import { useTools } from '../state/app';
import { Icon, type IconName } from '../ui/icons';
import { Badge, ContextMenu, DropdownMenu, IconButton, Select, Slider, cx, type MenuItem } from '../ui/kit';

const TYPE_ICON: Record<Layer['type'], IconName> = { raster: 'image', group: 'folder', adjustment: 'adjust', fill: 'fill', text: 'text', procedural: 'sparkle', decal: 'decal', shape: 'shape' };

/**
 * Draws a pixel buffer into a 32 px thumbnail at its document position. It samples the buffer
 * directly (3×3 points per thumbnail pixel), so the cost does not grow with the layer size: a
 * 2048² layer is never copied or uploaded for a thumbnail.
 */
function drawSmall(ctx: CanvasRenderingContext2D, b: PixelBuffer, bx: number, by: number, docW: number, docH: number): void {
  const sc = Math.min(32 / docW, 32 / docH);
  const dx = (32 - docW * sc) / 2 + bx * sc, dy = (32 - docH * sc) / 2 + by * sc, dw = b.width * sc, dh = b.height * sc;
  const x0 = Math.max(0, Math.floor(dx)), y0 = Math.max(0, Math.floor(dy));
  const x1 = Math.min(32, Math.ceil(dx + dw)), y1 = Math.min(32, Math.ceil(dy + dh));
  if (x1 <= x0 || y1 <= y0) return;
  const img = new ImageData(x1 - x0, y1 - y0);
  const N = 3;
  for (let py = y0; py < y1; py++)
    for (let px = x0; px < x1; px++) {
      let r = 0, g = 0, bl = 0, a = 0, n = 0;
      for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          const sx = Math.floor(((px + (i + 0.5) / N - dx) / dw) * b.width), sy = Math.floor(((py + (j + 0.5) / N - dy) / dh) * b.height);
          n++;
          if (sx < 0 || sy < 0 || sx >= b.width || sy >= b.height) continue;
          const k = (sy * b.width + sx) * 4, al = b.data[k + 3];
          r += b.data[k] * al; g += b.data[k + 1] * al; bl += b.data[k + 2] * al; a += al;
        }
      const o = ((py - y0) * (x1 - x0) + (px - x0)) * 4;
      if (a > 0) { img.data[o] = r / a; img.data[o + 1] = g / a; img.data[o + 2] = bl / a; img.data[o + 3] = a / n; }
    }
  ctx.putImageData(img, x0, y0);
}

function Thumb({ s, layer, stamp }: { s: DocSession; layer: Layer; stamp: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 32, 32);
    if (!isPixelLayer(layer)) return;
    const b = s.store.get(layer.pixels);
    if (!b) return;
    drawSmall(ctx, b, layer.bounds.x, layer.bounds.y, s.doc.width, s.doc.height);
  }, [s, layer, stamp]);
  if (!isPixelLayer(layer)) {
    const swatch = layer.type === 'fill' && layer.fill.kind === 'solid' ? layer.fill.color : null;
    return (
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-line bg-panel3 text-mute" style={swatch ? { background: swatch } : undefined}>
        {!swatch && <Icon name={TYPE_ICON[layer.type]} size={15} />}
      </div>
    );
  }
  return <canvas ref={ref} width={32} height={32} className="checker h-8 w-8 shrink-0 rounded border border-line" />;
}

function MaskThumb({ s, layer, stamp, active, onClick }: { s: DocSession; layer: Layer; stamp: number; active: boolean; onClick: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const m = layer.mask;
    if (!c || !m) return;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = m.defaultValue ? '#fff' : '#000';
    ctx.fillRect(0, 0, 32, 32);
    const b = s.store.get(m.pixels);
    if (!b) return;
    drawSmall(ctx, b, m.bounds.x, m.bounds.y, s.doc.width, s.doc.height);
  }, [s, layer, stamp]);
  if (!layer.mask) return null;
  return (
    <canvas
      ref={ref}
      width={32}
      height={32}
      title="Layer mask — click to paint on the mask (Q)"
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={cx('h-8 w-8 shrink-0 rounded border', active ? 'border-accent' : 'border-line', !layer.mask.enabled && 'opacity-30')}
    />
  );
}

const CHANNELS: { id: ChannelId; label: string; title: string }[] = [
  { id: 'color', label: 'Colour', title: 'RGB of the texture' },
  { id: 'mask', label: 'Camo mask', title: 'Weapon textures: where the camo shows (exported to the colour map alpha). White = camo' },
  { id: 'specular', label: 'Specular', title: 'Specular colour (spec map RGB)' },
  { id: 'gloss', label: 'Gloss', title: 'Glossiness (spec map alpha). White = glossy' },
];

export function LayersPanel({ s }: { s: DocSession }) {
  useSessionTick(s);
  const stamp = useSessionTick(s, ['pixels', 'structure', 'history'], 600);
  const maskEdit = useTools((t) => t.maskEdit);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<{ id: string; where: 'above' | 'below' | 'into' } | null>(null);
  const active = s.activeLayer;
  const stack = s.stack();

  const rows: { layer: Layer; depth: number }[] = [];
  const visit = (list: Layer[], depth: number) => {
    for (let i = list.length - 1; i >= 0; i--) {
      const l = list[i];
      rows.push({ layer: l, depth });
      if (l.type === 'group' && !l.collapsed) visit(l.children, depth + 1);
    }
  };
  visit(stack, 0);

  const contextItems = (id: string): MenuItem[] => {
    const f = ops.locate(s.doc, id);
    const l = f?.layer;
    if (!l) return [];
    return [
      { label: 'Rename', onClick: () => setRenaming(id) },
      { label: 'Duplicate', shortcut: 'Ctrl+J', onClick: () => ops.duplicateLayer(s, id) },
      { label: 'Delete', onClick: () => ops.deleteLayer(s, id) },
      { separator: true },
      { label: 'Group', shortcut: 'Ctrl+G', onClick: () => ops.groupLayers(s, id) },
      { label: 'Ungroup', disabled: l.type !== 'group', onClick: () => ops.ungroup(s, id) },
      { label: 'Merge down', disabled: !f || f.index === 0, onClick: () => ops.mergeDown(s, id) },
      { label: 'Rasterize', disabled: l.type === 'raster' || l.type === 'adjustment', onClick: () => ops.rasterizeLayer(s, id) },
      { separator: true },
      { label: l.clip ? 'Release clipping mask' : 'Create clipping mask', onClick: () => s.updateLayer(id, (x) => { x.clip = !x.clip; }, 'Toggle clipping') },
      { label: l.locked ? 'Unlock' : 'Lock', onClick: () => s.updateLayer(id, (x) => { x.locked = !x.locked; }, l.locked ? 'Unlock layer' : 'Lock layer') },
      { label: 'Select layer pixels', onClick: () => ops.selectLayerAlpha(s, id) },
      { separator: true },
      ...(l.mask
        ? [
            { label: l.mask.enabled ? 'Disable mask' : 'Enable mask', onClick: () => ops.toggleMask(s, id) },
            { label: 'Invert mask', onClick: () => ops.invertMask(s, id) },
            { label: 'Apply mask', disabled: !isPixelLayer(l), onClick: () => ops.applyMask(s, id) },
            { label: 'Delete mask', onClick: () => ops.deleteMask(s, id) },
          ]
        : [
            { label: 'Add mask (reveal all)', onClick: () => ops.addMask(s, id, 'reveal') },
            { label: 'Add mask (hide all)', onClick: () => ops.addMask(s, id, 'hide') },
            { label: 'Add mask from selection', disabled: !s.selection, onClick: () => ops.addMask(s, id, 'selection') },
          ]),
    ];
  };

  const onDrop = (targetId: string) => {
    if (dragId && dropHint && dragId !== targetId) ops.moveLayer(s, dragId, targetId, dropHint.where);
    setDragId(null);
    setDropHint(null);
  };

  const solo = (id: string) => {
    // Alt+click on the eye: show only this layer (or restore all)
    const others = rows.filter((r) => r.layer.id !== id);
    const allHidden = others.every((r) => !r.layer.visible);
    s.commit(allHidden ? 'Show all layers' : 'Solo layer', (d) => {
      const walk = (list: Layer[]) => list.forEach((l) => {
        if (l.id !== id && !(l.type === 'group' && findLayer(l.children, id))) l.visible = allHidden;
        else l.visible = true;
        if (l.type === 'group') walk(l.children);
      });
      walk(d.stacks[s.channel] ?? []);
    }, { channel: s.channel });
  };

  const available = CHANNELS.filter((c) => c.id === 'color' || s.doc.stacks[c.id]?.length);
  const missing = CHANNELS.filter((c) => c.id !== 'color' && !s.doc.stacks[c.id]?.length && !(c.id === 'mask' && s.doc.kind === 'camo'));

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="layers-panel">
      <div className="flex items-center gap-0.5 border-b border-line px-1 py-1">
        {available.map((c) => (
          <button key={c.id} title={c.title} onClick={() => s.setChannel(c.id)} className={cx('h-6 rounded px-2 text-[11px]', s.channel === c.id ? 'bg-accent text-black' : 'text-mute hover:bg-panel3 hover:text-fg')} data-testid={`channel-${c.id}`}>
            {c.label}
          </button>
        ))}
        {missing.length > 0 && (
          <DropdownMenu label={<Icon name="plus" size={13} />} items={missing.map((c) => ({ label: `Add ${c.label.toLowerCase()} channel`, onClick: () => { ops.ensureChannel(s, c.id); s.setChannel(c.id); } }))} />
        )}
      </div>
      {active && (
        <div className="space-y-1 border-b border-line p-2">
          <Select
            value={active.blend}
            onChange={(v) => s.updateLayer(active.id, { blend: v }, 'Blend mode')}
            options={[...(active.type === 'group' ? [{ value: 'pass-through' as const, label: 'Pass Through' }] : []), ...BLEND_MODES.map((b) => ({ value: b.id, label: b.label }))]}
          />
          <Slider
            label="Opacity"
            value={Math.round(active.opacity * 100)}
            min={0}
            max={100}
            unit="%"
            onChange={(v) => ops.previewLayer(s, active.id, (l) => { l.opacity = v / 100; })}
            onCommit={(v) => ops.commitLayerPreview(s, active.id, (l) => { l.opacity = v / 100; }, 'Layer opacity')}
          />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto" onDragOver={(e) => e.preventDefault()}>
        {rows.map(({ layer: l, depth }) => {
          const isActive = l.id === s.activeLayerId;
          const hint = dropHint?.id === l.id ? dropHint.where : null;
          return (
            <div
              key={l.id}
              draggable={renaming !== l.id}
              onDragStart={(e) => { setDragId(l.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', l.id); }}
              onDragEnd={() => { setDragId(null); setDropHint(null); }}
              onDragOver={(e) => {
                e.preventDefault();
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                const f = (e.clientY - r.top) / r.height;
                setDropHint({ id: l.id, where: l.type === 'group' && f > 0.3 && f < 0.7 ? 'into' : f < 0.5 ? 'above' : 'below' });
              }}
              onDrop={(e) => { e.preventDefault(); onDrop(l.id); }}
              onClick={() => s.setActiveLayer(l.id)}
              onContextMenu={(e) => { e.preventDefault(); s.setActiveLayer(l.id); setMenu({ x: e.clientX, y: e.clientY, id: l.id }); }}
              data-testid="layer-row"
              data-layer-name={l.name}
              className={cx(
                'group relative flex h-11 cursor-default items-center gap-1.5 border-b border-line/60 pr-1',
                isActive ? 'bg-accent/12 text-fg' : 'hover:bg-panel2',
                dragId === l.id && 'opacity-40',
                hint === 'into' && 'outline outline-1 outline-accent',
              )}
              style={{ paddingLeft: 4 + depth * 14 }}
            >
              {hint === 'above' && <div className="absolute left-0 right-0 top-0 h-0.5 bg-accent" />}
              {hint === 'below' && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-accent" />}
              {isActive && <div className="absolute bottom-0 left-0 top-0 w-0.5 bg-accent" />}
              <button
                className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-panel3', l.visible ? 'text-fg' : 'text-dim')}
                title="Visibility (Alt+click: solo)"
                aria-label={l.visible ? 'Hide layer' : 'Show layer'}
                onClick={(e) => { e.stopPropagation(); if (e.altKey) solo(l.id); else s.updateLayer(l.id, { visible: !l.visible }, l.visible ? 'Hide layer' : 'Show layer'); }}
              >
                <Icon name={l.visible ? 'eye' : 'eyeoff'} size={14} />
              </button>
              {l.type === 'group' ? (
                <button className="flex h-5 w-4 items-center justify-center text-mute" onClick={(e) => { e.stopPropagation(); s.updateLayer(l.id, (x) => { if (x.type === 'group') x.collapsed = !x.collapsed; }, 'Toggle group'); }}>
                  <Icon name={l.collapsed ? 'chevronRight' : 'chevronDown'} size={12} />
                </button>
              ) : l.clip ? (
                <span className="w-4 text-center text-accent" title="Clipped to the layer below">↳</span>
              ) : (
                <span className="w-4" />
              )}
              <Thumb s={s} layer={l} stamp={stamp} />
              <MaskThumb s={s} layer={l} stamp={stamp} active={isActive && maskEdit} onClick={() => { s.setActiveLayer(l.id); useTools.getState().set({ maskEdit: !maskEdit || !isActive }); }} />
              <div className="min-w-0 flex-1">
                {renaming === l.id ? (
                  <input
                    autoFocus
                    defaultValue={l.name}
                    className="w-full"
                    onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => { ops.renameLayer(s, l.id, e.target.value); setRenaming(null); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); }}
                  />
                ) : (
                  <div className="truncate" onDoubleClick={() => setRenaming(l.id)} title={l.name}>{l.name}</div>
                )}
                <div className="flex items-center gap-1 text-[10px] text-dim">
                  <span>{l.type === 'adjustment' ? ADJUSTMENT_LABELS[l.adjustment.kind] : l.blend !== 'normal' && l.blend !== 'pass-through' ? BLEND_MODES.find((b) => b.id === l.blend)?.label : l.type}</span>
                  {l.opacity < 1 && <span>{Math.round(l.opacity * 100)}%</span>}
                  {l.role === 'original' && <Badge>game</Badge>}
                  {l.role === 'generated' && <Badge tone="accent">gen</Badge>}
                  {l.effects && Object.values(l.effects).some((x) => x?.enabled) && <Badge tone="accent">fx</Badge>}
                  {l.preserved && Object.keys(l.preserved).some((k) => k.startsWith('psd')) && <Badge tone="warn">psd</Badge>}
                </div>
              </div>
              {l.locked && <Icon name="lock" size={12} className="text-dim" />}
            </div>
          );
        })}
        {!rows.length && <div className="p-4 text-center text-mute">No layers in this channel. Add one with the + button.</div>}
      </div>
      <div className="flex items-center gap-0.5 border-t border-line p-1">
        <IconButton icon="plus" title="New layer (Ctrl+Shift+N)" onClick={() => ops.addRasterLayer(s)} data-testid="add-layer" />
        <IconButton icon="group" title="New group" onClick={() => ops.addGroup(s)} />
        <DropdownMenu
          label={<Icon name="adjust" size={15} />}
          items={[
            ...(Object.keys(ADJUSTMENT_LABELS) as Adjustment['kind'][]).map((k) => ({ label: ADJUSTMENT_LABELS[k], onClick: () => ops.addAdjustment(s, k) })),
            { separator: true },
            { label: 'Colour fill', onClick: () => ops.addFill(s, { kind: 'solid', color: useTools.getState().primary }) },
            { label: 'Gradient fill', onClick: () => ops.addFill(s, { kind: 'gradient', angle: 90, radial: false, stops: [{ pos: 0, color: useTools.getState().primary }, { pos: 1, color: useTools.getState().secondary }] }) },
          ]}
        />
        <IconButton icon="mask" title="Add layer mask (from selection if any)" disabled={!active || !!active.mask} onClick={() => ops.addMask(s, undefined, s.selection ? 'selection' : 'reveal')} />
        <IconButton icon="clip" title="Toggle clipping mask" disabled={!active} active={!!active?.clip} onClick={() => active && s.updateLayer(active.id, { clip: !active.clip }, 'Toggle clipping')} />
        <IconButton icon="copy" title="Duplicate (Ctrl+J)" disabled={!active} onClick={() => ops.duplicateLayer(s)} />
        <IconButton icon="merge" title="Merge down (Ctrl+M)" disabled={!active} onClick={() => ops.mergeDown(s)} />
        <IconButton icon={active?.locked ? 'lock' : 'unlock'} title="Lock layer" disabled={!active} active={!!active?.locked} onClick={() => active && s.updateLayer(active.id, { locked: !active.locked }, 'Lock layer')} />
        <div className="flex-1" />
        <IconButton icon="trash" title="Delete layer" disabled={!active} onClick={() => ops.deleteLayer(s)} data-testid="delete-layer" />
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={contextItems(menu.id)} onClose={() => setMenu(null)} />}
    </div>
  );
}

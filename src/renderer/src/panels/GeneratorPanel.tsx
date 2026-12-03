/** Procedural pattern generator: style gallery, parameters, palette, seed, live preview → editable layers. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DocSession } from '../engine/session';
import { STYLES, STYLE_MAP } from '@shared/generate/styles';
import { flattenPattern, patternToLayers, type GenerateRequest } from '@shared/generate/generator';
import { compute } from '../engine/compute';
import { useGenerator } from '../state/generator';
import { useApp } from '../state/app';
import { bakeFor, useModel } from '../state/model';
import { errorMessage } from '../lib/api';
import { Button, ColorInput, IconButton, Section, Select, Slider, cx } from '../ui/kit';
import { Icon } from '../ui/icons';
import type { GroupLayer } from '@shared/document/model';
import * as ops from '../engine/layerOps';

const thumbCache = new Map<string, string>();

function toDataUrl(buf: { width: number; height: number; data: Uint8ClampedArray }): string {
  const c = document.createElement('canvas');
  c.width = buf.width;
  c.height = buf.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(buf.data), buf.width, buf.height), 0, 0);
  return c.toDataURL();
}

export function StyleThumb({ id }: { id: string }) {
  const [url, setUrl] = useState(thumbCache.get(id) ?? '');
  useEffect(() => {
    if (url) return;
    let alive = true;
    const st = STYLE_MAP.get(id)!;
    compute
      .generate({ style: id, seed: 7, params: {}, palette: st.palette, scale: 2, space: 'tile', width: 72, height: 72 })
      .then((r) => {
        const u = toDataUrl(flattenPattern(r));
        thumbCache.set(id, u);
        if (alive) setUrl(u);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id, url]);
  return url ? <img src={url} alt="" className="h-full w-full object-cover" draggable={false} /> : <div className="h-full w-full animate-pulse bg-panel3" />;
}

export function GeneratorPanel({ s }: { s: DocSession }) {
  const g = useGenerator();
  const binding = useModel((m) => m.binding);
  const settings = useApp((a) => a.settings);
  const toast = useApp((a) => a.toast);
  const [category, setCategory] = useState<string>('All');
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const timer = useRef<number | null>(null);
  const style = STYLE_MAP.get(g.style) ?? STYLES[0];
  const isSkin = s.doc.kind === 'skin';
  const canObject = isSkin && !!binding;

  const req = useMemo<GenerateRequest>(() => ({ style: g.style, seed: g.seed, params: g.params, palette: g.palette, scale: g.scale, space: g.space === 'object' && !canObject ? 'tile' : g.space, width: s.doc.width, height: s.doc.height, supersample: 2 }), [g.style, g.seed, g.params, g.palette, g.scale, g.space, canObject, s.doc.width, s.doc.height]);

  // live preview (small, tile/uv space)
  useEffect(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const aspect = s.doc.height / s.doc.width;
      const w = 192, h = Math.max(16, Math.round(192 * aspect));
      compute
        .generate({ ...req, space: 'tile', width: w, height: h, supersample: 1 })
        .then((r) => setPreview(toDataUrl(flattenPattern(r))))
        .catch(() => undefined);
    }, 120);
  }, [req, s.doc.width, s.doc.height]);

  const run = async () => {
    setBusy(true);
    try {
      let surface;
      if (req.space === 'object' && binding) {
        const bake = bakeFor(binding, s.doc.width, s.doc.height);
        s.bake = bake;
        surface = { width: bake.width, height: bake.height, positions: bake.positions, normals: bake.normals, valid: bake.valid };
      }
      const r = await compute.generate(req, surface);
      const layers = patternToLayers(r, req);
      layers.buffers.forEach((b, id) => s.store.set(id, b));
      const existing = g.editingGroupId ? ops.locate(s.doc, g.editingGroupId) : null;
      if (existing && existing.layer.type === 'group') {
        const keep = existing.layer;
        s.commit('Regenerate pattern', (d) => {
          const f = ops.locate(d, keep.id);
          if (!f) return;
          const ng: GroupLayer = { ...layers.group, id: keep.id, name: keep.name, visible: keep.visible, opacity: keep.opacity, blend: keep.blend, mask: keep.mask, clip: keep.clip };
          f.siblings[f.index] = ng;
        });
        toast('ok', 'Pattern regenerated', 'The group was replaced; undo (Ctrl+Z) restores the previous version.');
      } else {
        s.insertLayers([layers.group], `Generate ${style.label}`, s.channel, { underPaint: true });
        g.set({ editingGroupId: layers.group.id });
        toast('ok', `${style.label} added as ${layers.group.children.length} layers`, 'Each colour is its own layer: recolour, mask or paint them freely.');
      }
    } catch (err) {
      toast('err', 'Generation failed', errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const cats = ['All', ...new Set(STYLES.map((x) => x.category))];

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto" data-testid="generator-panel">
      <div className="flex flex-wrap gap-1 p-2">
        {cats.map((c) => (
          <button key={c} onClick={() => setCategory(c)} className={cx('h-6 rounded px-2 text-[11px]', category === c ? 'bg-accent text-black' : 'bg-panel2 text-mute hover:text-fg')}>{c}</button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1.5 px-2">
        {STYLES.filter((x) => category === 'All' || x.category === category).map((x) => (
          <button key={x.id} title={x.description} onClick={() => g.setStyle(x.id)} data-testid={`style-${x.id}`}
            className={cx('overflow-hidden rounded border text-left', g.style === x.id ? 'border-accent ring-1 ring-accent' : 'border-line hover:border-line2')}>
            <div className="aspect-square"><StyleThumb id={x.id} /></div>
            <div className="truncate bg-panel2 px-1 py-0.5 text-[10px]">{x.label}</div>
          </button>
        ))}
      </div>
      <Section title={style.label} icon="sparkle">
        <div className="text-[11px] text-mute">{style.description}</div>
        {preview && <img src={preview} alt="Preview" className="w-full rounded border border-line" style={{ imageRendering: 'auto' }} />}
        <Select
          label="Mapping"
          value={g.space}
          onChange={(v) => g.set({ space: v })}
          options={[
            { value: 'tile', label: s.doc.kind === 'camo' ? 'Seamless tile (camo)' : 'Seamless tile over texture' },
            { value: 'uv', label: 'Texture UV space' },
            ...(isSkin ? [{ value: 'object' as const, label: canObject ? '3D object space (no seams)' : '3D object space (needs a model)' }] : []),
          ]}
        />
        <Slider label={g.space === 'object' ? 'Density' : 'Repeats'} value={g.scale} min={g.space === 'object' ? 0.2 : 1} max={g.space === 'object' ? 30 : 24} step={g.space === 'object' ? 0.1 : 1} onChange={(v) => g.set({ scale: v })} />
        {style.params.map((p) => (
          <Slider key={p.key} label={p.label} value={g.params[p.key] ?? p.def} min={p.min} max={p.max} step={p.step} onChange={(v) => g.set({ params: { ...g.params, [p.key]: v } })} />
        ))}
        <div className="flex items-center gap-2">
          <span className="w-24 shrink-0 text-mute">Seed</span>
          <input type="text" className="w-20" value={g.seed} onChange={(e) => g.set({ seed: Math.max(0, parseInt(e.target.value, 10) || 0) })} />
          <IconButton icon="refresh" title="Random seed" onClick={() => g.set({ seed: Math.floor(Math.random() * 1e6) })} data-testid="random-seed" />
        </div>
      </Section>
      <Section title="Colours" icon="palette">
        {style.layerNames.map((n, i) => (
          <ColorInput key={i} label={n} value={g.palette[i] ?? style.palette[i]} onChange={(v) => { const p = [...g.palette]; p[i] = v; g.set({ palette: p }); }} />
        ))}
        <div className="flex flex-wrap gap-1 pt-1">
          <Button small onClick={() => g.set({ palette: [...style.palette] })}>Reset</Button>
          <Button small onClick={() => g.set({ palette: [...g.palette].sort(() => Math.random() - 0.5) })}>Shuffle</Button>
          <Button small onClick={() => void useApp.getState().updateSettings({ palettes: [...settings.palettes, { name: `${style.label} ${settings.palettes.length + 1}`, colors: g.palette }] })}>Save palette</Button>
        </div>
        {settings.palettes.length > 0 && (
          <div className="space-y-1 pt-1">
            {settings.palettes.map((p, i) => (
              <div key={i} className="flex items-center gap-1">
                <button className="flex flex-1 items-center gap-1 rounded px-1 py-0.5 text-left hover:bg-panel3" onClick={() => g.set({ palette: style.palette.map((c, k) => p.colors[k] ?? c) })}>
                  {p.colors.slice(0, 6).map((c, k) => <span key={k} className="h-3.5 w-3.5 rounded-sm border border-line" style={{ background: c }} />)}
                  <span className="truncate text-[11px] text-mute">{p.name}</span>
                </button>
                <IconButton icon="close" size={11} title="Delete palette" className="h-5 w-5" onClick={() => void useApp.getState().updateSettings({ palettes: settings.palettes.filter((_, k) => k !== i) })} />
              </div>
            ))}
          </div>
        )}
      </Section>
      <Section title="Presets" icon="star" defaultOpen={false}>
        <Button small icon="plus" onClick={() => void useApp.getState().updateSettings({ generatorPresets: [...settings.generatorPresets, { name: `${style.label} preset ${settings.generatorPresets.length + 1}`, style: g.style, params: { ...g.params, seed: g.seed, scale: g.scale, space: g.space, palette: g.palette } }] })}>Save current as preset</Button>
        {settings.generatorPresets.map((p, i) => (
          <div key={i} className="flex items-center gap-1">
            <button className="flex-1 truncate rounded px-1 py-0.5 text-left hover:bg-panel3" onClick={() => {
              const pr = p.params as Record<string, unknown>;
              g.setStyle(p.style);
              const nums: Record<string, number> = {};
              for (const [k, v] of Object.entries(pr)) if (typeof v === 'number' && !['seed', 'scale'].includes(k)) nums[k] = v;
              g.set({ params: { ...useGenerator.getState().params, ...nums }, seed: typeof pr.seed === 'number' ? pr.seed : g.seed, scale: typeof pr.scale === 'number' ? pr.scale : g.scale, space: pr.space === 'uv' || pr.space === 'object' ? pr.space : 'tile', palette: Array.isArray(pr.palette) ? (pr.palette as string[]) : useGenerator.getState().palette });
            }}>{p.name}</button>
            <IconButton icon="close" size={11} title="Delete preset" className="h-5 w-5" onClick={() => void useApp.getState().updateSettings({ generatorPresets: settings.generatorPresets.filter((_, k) => k !== i) })} />
          </div>
        ))}
      </Section>
      <div className="sticky bottom-0 mt-auto space-y-1 border-t border-line bg-panel p-2">
        {g.editingGroupId && ops.locate(s.doc, g.editingGroupId) && (
          <div className="flex items-center gap-1 text-[11px] text-mute">
            <Icon name="link" size={12} /> Editing an existing generated group
            <button className="ml-auto text-accent hover:underline" onClick={() => g.set({ editingGroupId: null })}>add new instead</button>
          </div>
        )}
        <Button variant="primary" icon="sparkle" className="w-full" disabled={busy} onClick={() => void run()} data-testid="generate">
          {busy ? 'Generating…' : g.editingGroupId && ops.locate(s.doc, g.editingGroupId) ? 'Regenerate group' : 'Generate as layers'}
        </Button>
      </div>
    </div>
  );
}

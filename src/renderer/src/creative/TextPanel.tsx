/** Text: gamertags and clan names with one-click style presets, custom fonts and missing-font checks. */
import { useEffect, useState } from 'react';
import type { DocSession } from '../engine/session';
import type { LayerEffects, TextLayer, TextSpec } from '@shared/document/model';
import { walkLayers } from '@shared/document/model';
import { readableOn } from '@shared/design/color';
import { api, errorMessage } from '../lib/api';
import * as ops from '../engine/layerOps';
import { listFonts } from '../engine/text';
import { findDesign } from '../engine/design';
import { useSessionTick } from '../engine/hooks';
import { useApp, useView } from '../state/app';
import { useModel } from '../state/model';
import { Button, Select, Slider, Toggle } from '../ui/kit';
import { Chip, Note, PanelTitle, Swatch, useCreative } from './common';
import { partRect } from './GraphicsPanel';

export interface TextStyle {
  id: string;
  label: string;
  /** fonts tried in order; the first one installed is used */
  fonts: string[];
  weight: number;
  italic?: boolean;
  upper?: boolean;
  spacing: number;
  /** colour: a fixed colour or 'design' (a readable colour from the current design) */
  color: string | 'design';
  outline?: { color: string | 'contrast'; width: number };
  effects?: LayerEffects;
}

export const TEXT_STYLES: TextStyle[] = [
  { id: 'stencil', label: 'Military stencil', fonts: ['Stencil', 'Bahnschrift SemiBold Condensed', 'Bahnschrift', 'Impact'], weight: 700, upper: true, spacing: 4, color: 'design' },
  { id: 'jersey', label: 'Sports jersey', fonts: ['Impact', 'Bahnschrift', 'Arial Black'], weight: 800, upper: true, spacing: 2, color: 'design', outline: { color: 'contrast', width: 6 } },
  { id: 'esports', label: 'Esports', fonts: ['Arial Black', 'Bahnschrift', 'Segoe UI'], weight: 900, italic: true, upper: true, spacing: 0, color: '#ffffff', outline: { color: '#000000', width: 5 }, effects: { dropShadow: { enabled: true, color: '#000000', opacity: 0.7, distance: 6, angle: 135, size: 6 } } },
  { id: 'graffiti', label: 'Graffiti', fonts: ['Ink Free', 'Segoe Script', 'Segoe Print', 'Comic Sans MS'], weight: 700, spacing: 0, color: 'design', outline: { color: '#111111', width: 7 }, effects: { dropShadow: { enabled: true, color: '#000000', opacity: 0.8, distance: 5, angle: 120, size: 2 } } },
  { id: 'luxury', label: 'Luxury', fonts: ['Georgia', 'Times New Roman', 'Palatino Linotype'], weight: 400, italic: true, spacing: 6, color: '#d8b25a', effects: { dropShadow: { enabled: true, color: '#000000', opacity: 0.5, distance: 2, angle: 135, size: 3 } } },
  { id: 'tech', label: 'Tech HUD', fonts: ['Consolas', 'Cascadia Mono', 'Courier New'], weight: 700, upper: true, spacing: 8, color: '#38e8ff', effects: { outerGlow: { enabled: true, color: '#38e8ff', opacity: 0.6, size: 10 } } },
  { id: 'neon', label: 'Neon', fonts: ['Segoe UI', 'Arial'], weight: 600, spacing: 2, color: '#ff3df2', effects: { outerGlow: { enabled: true, color: '#ff3df2', opacity: 0.85, size: 16 } } },
  { id: 'tactical', label: 'Tactical', fonts: ['Bahnschrift', 'Segoe UI', 'Arial'], weight: 600, upper: true, spacing: 10, color: 'design' },
  { id: 'clean', label: 'Clean', fonts: ['Segoe UI', 'Arial'], weight: 600, spacing: 1, color: 'design' },
  { id: 'retro', label: 'Retro', fonts: ['Trebuchet MS', 'Verdana'], weight: 800, italic: true, spacing: 1, color: '#ffcc33', outline: { color: '#e0306a', width: 5 } },
  { id: 'engraved', label: 'Engraved', fonts: ['Georgia', 'Times New Roman'], weight: 700, upper: true, spacing: 3, color: '#2a2a2a', effects: { dropShadow: { enabled: true, color: '#ffffff', opacity: 0.35, distance: 2, angle: 270, size: 0 } } },
  { id: 'blocky', label: 'Blocky', fonts: ['Arial Black', 'Impact'], weight: 900, upper: true, spacing: 0, color: 'design', outline: { color: 'contrast', width: 4 } },
];

const availability = new Map<string, boolean>();
/** True if the font is installed (or loaded): its glyphs measure differently from the fallbacks. */
export function fontAvailable(name: string): boolean {
  const hit = availability.get(name);
  if (hit !== undefined) return hit;
  const c = document.createElement('canvas').getContext('2d')!;
  const probe = 'mmmmmmmmmmlli1WQ@#';
  let ok = false;
  for (const base of ['monospace', 'serif', 'sans-serif']) {
    c.font = `72px ${base}`;
    const w0 = c.measureText(probe).width;
    c.font = `72px "${name}", ${base}`;
    if (c.measureText(probe).width !== w0) { ok = true; break; }
  }
  availability.set(name, ok);
  return ok;
}

let libraryFontsLoaded: Promise<string[]> | null = null;
/** Registers fonts from the app's font library with the page (once per run). */
export function loadLibraryFonts(): Promise<string[]> {
  libraryFontsLoaded ??= (async () => {
    const out: string[] = [];
    const list = await api.library.list('fonts').catch(() => []);
    for (const f of list) {
      try {
        const bytes = await api.library.read('fonts', f.name);
        const family = f.name.replace(/\.(ttf|otf|woff2?)$/i, '');
        const face = new FontFace(family, bytes.slice().buffer);
        await face.load();
        document.fonts.add(face);
        availability.set(family, true);
        out.push(family);
      } catch {
        /* a broken font file is skipped; the panel lists only fonts that loaded */
      }
    }
    return out;
  })();
  return libraryFontsLoaded;
}

function pickFont(st: TextStyle): string {
  return st.fonts.find(fontAvailable) ?? 'Segoe UI';
}

function designColors(s: DocSession): string[] {
  const d = findDesign(s)?.spec;
  return [...new Set([...(d?.base.palette ?? []), ...(d?.overlay?.palette ?? [])])];
}

/** Text settings for a style, sized so the text spans about `widthFrac` of the target area. */
export function styledText(s: DocSession, st: TextStyle, text: string, area: { x: number; y: number; w: number; h: number }, widthFrac = 0.6): { spec: TextSpec; effects?: LayerEffects } {
  const font = pickFont(st);
  const shown = st.upper ? text.toUpperCase() : text;
  const pal = designColors(s);
  const bg = pal[0] ?? '#3a3a3a';
  const color = st.color === 'design' ? (pal.slice(1).sort((a, b) => (readableOn(b) === readableOn(bg) ? 0 : 1) - (readableOn(a) === readableOn(bg) ? 0 : 1))[0] ?? readableOn(bg)) : st.color;
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.font = `${st.italic ? 'italic ' : ''}${st.weight} 100px "${font}", sans-serif`;
  const w100 = Math.max(1, ctx.measureText(shown).width + st.spacing * shown.length);
  const size = Math.max(8, Math.min(area.h * 0.8, (area.w * widthFrac * 100) / w100));
  const k = size / 100;
  const spec: TextSpec = {
    text: shown, font, size: Math.round(size), weight: st.weight, italic: !!st.italic, color, align: 'center',
    letterSpacing: Math.round(st.spacing * k * 4) / 4,
    x: Math.round(area.x + area.w / 2), y: Math.round(area.y + area.h / 2 - size * 0.6), rotation: 0,
    outlineColor: st.outline ? (st.outline.color === 'contrast' ? readableOn(color) : st.outline.color) : undefined,
    outlineWidth: st.outline ? Math.max(1, Math.round(st.outline.width * k)) : undefined,
  };
  let effects: LayerEffects | undefined;
  if (st.effects) {
    effects = JSON.parse(JSON.stringify(st.effects)) as LayerEffects;
    if (effects.dropShadow) { effects.dropShadow.distance = Math.max(1, Math.round(effects.dropShadow.distance * k)); effects.dropShadow.size = Math.round(effects.dropShadow.size * k); }
    if (effects.outerGlow) effects.outerGlow.size = Math.max(1, Math.round(effects.outerGlow.size * k));
  }
  return { spec, effects };
}

export function addStyledText(s: DocSession, st: TextStyle, text: string, part: string | null): void {
  const W = s.doc.width, H = s.doc.height;
  const rect = s.doc.kind === 'skin' ? partRect(useModel.getState().binding, part, W, H) : null;
  const { spec, effects } = styledText(s, st, text, rect ?? { x: 0, y: 0, w: W, h: H }, rect ? 0.85 : 0.6);
  if (s.channel !== 'color') s.setChannel('color');
  ops.addText(s, spec);
  const id = s.activeLayerId;
  if (id) s.updateLayer(id, (l) => { l.name = `Text: ${text.slice(0, 30)}`; l.preserved = { ...(l.preserved ?? {}), textStyle: st.id }; if (effects) l.effects = effects; }, `Style text: ${st.label}`);
  useCreative.getState().set({ lastAction: 'text' });
}

export function textLayers(s: DocSession): TextLayer[] {
  const out: TextLayer[] = [];
  walkLayers(s.doc.stacks.color ?? [], (l) => { if (l.type === 'text') out.push(l); });
  return out;
}

function TextEditor({ s, l, fonts }: { s: DocSession; l: TextLayer; fonts: string[] }) {
  const [d, setD] = useState<TextSpec>(l.text);
  useEffect(() => setD(l.text), [l.id, l.text]);
  const commit = (p: Partial<TextSpec>, label = 'Edit text') => ops.updateText(s, l.id, p, label);
  const pal = [...new Set([...designColors(s), '#ffffff', '#111111', '#d8b25a'])].slice(0, 9);
  const missing = !fontAvailable(l.text.font);
  const restyle = (st: TextStyle) => {
    const { spec, effects } = styledText(s, st, l.text.text, { x: l.text.x - s.doc.width / 2, y: l.text.y, w: s.doc.width, h: l.text.size * 2 }, 0.6);
    s.commit(`Text style: ${st.label}`, (doc) => {
      walkLayers(doc.stacks.color ?? [], (x) => {
        if (x.id !== l.id || x.type !== 'text') return;
        x.effects = effects;
        x.preserved = { ...(x.preserved ?? {}), textStyle: st.id };
      });
    });
    commit({ ...spec, x: l.text.x, y: l.text.y, size: l.text.size, letterSpacing: Math.round((spec.letterSpacing / Math.max(1, spec.size)) * l.text.size * 4) / 4, outlineWidth: spec.outlineWidth ? Math.max(1, Math.round((spec.outlineWidth / spec.size) * l.text.size)) : undefined }, `Text style: ${st.label}`);
  };
  return (
    <div className="space-y-2" data-testid="text-editor">
      <input className="w-full" value={d.text} onChange={(e) => setD({ ...d, text: e.target.value })} onBlur={() => d.text !== l.text.text && commit({ text: d.text })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} data-testid="text-edit-content" />
      {missing && <Note tone="warn">The font “{l.text.font}” is not installed on this PC. The text keeps its look until you edit it; then a fallback font is used. Load the font file below to fix this.</Note>}
      <Select label="Style" value={String(l.preserved?.textStyle ?? '')} onChange={(v) => { const st = TEXT_STYLES.find((x) => x.id === v); if (st) restyle(st); }} options={[{ value: '', label: 'Custom' }, ...TEXT_STYLES.map((x) => ({ value: x.id, label: x.label }))]} />
      <Select label="Font" value={l.text.font} onChange={(v) => commit({ font: v }, 'Change font')} options={[...new Set([l.text.font, ...fonts])].map((f) => ({ value: f, label: f }))} />
      <Slider label="Size" value={d.size} min={6} max={Math.round(s.doc.height / 2)} onChange={(v) => setD({ ...d, size: v })} onCommit={(v) => commit({ size: v }, 'Resize text')} />
      <Slider label="Turn" value={d.rotation} min={-180} max={180} unit="°" onChange={(v) => setD({ ...d, rotation: v })} onCommit={(v) => commit({ rotation: v }, 'Rotate text')} />
      <Slider label="Left / right" value={d.x} min={0} max={s.doc.width} onChange={(v) => setD({ ...d, x: v })} onCommit={(v) => commit({ x: v }, 'Move text')} />
      <Slider label="Up / down" value={d.y} min={0} max={s.doc.height} onChange={(v) => setD({ ...d, y: v })} onCommit={(v) => commit({ y: v }, 'Move text')} />
      <Slider label="Letter spacing" value={d.letterSpacing} min={-10} max={Math.max(40, d.size)} onChange={(v) => setD({ ...d, letterSpacing: v })} onCommit={(v) => commit({ letterSpacing: v }, 'Letter spacing')} />
      <div>
        <div className="mb-1 text-[11px] text-mute">Colour</div>
        <div className="flex flex-wrap gap-1">{pal.map((c) => <Swatch key={c} size="sm" color={c} active={l.text.color === c} onClick={() => commit({ color: c }, 'Text colour')} />)}</div>
      </div>
      <div className="grid grid-cols-2 gap-1">
        <Toggle label="Outline" checked={!!l.text.outlineWidth} onChange={(v) => commit({ outlineColor: v ? readableOn(l.text.color) : undefined, outlineWidth: v ? Math.max(1, Math.round(l.text.size / 16)) : undefined }, 'Text outline')} />
        <Toggle label="Italic" checked={l.text.italic} onChange={(v) => commit({ italic: v }, 'Italic')} />
        <Toggle label="Shadow" checked={!!l.effects?.dropShadow?.enabled} onChange={(v) => s.updateLayer(l.id, (x) => { x.effects = { ...(x.effects ?? {}), dropShadow: { enabled: v, color: '#000000', opacity: 0.6, distance: Math.max(1, Math.round(l.text.size / 14)), angle: 135, size: Math.max(1, Math.round(l.text.size / 14)) } }; }, 'Text shadow')} />
        <Toggle label="Glow" checked={!!l.effects?.outerGlow?.enabled} onChange={(v) => s.updateLayer(l.id, (x) => { x.effects = { ...(x.effects ?? {}), outerGlow: { enabled: v, color: l.text.color, opacity: 0.8, size: Math.max(2, Math.round(l.text.size / 6)) } }; }, 'Text glow')} />
      </div>
      <div className="flex gap-1">
        <Button small icon="copy" onClick={() => ops.duplicateLayer(s, l.id)}>Duplicate</Button>
        <Button small icon="trash" onClick={() => ops.deleteLayer(s, l.id)}>Remove</Button>
      </div>
    </div>
  );
}

export function TextPanel({ s }: { s: DocSession }) {
  useSessionTick(s, ['structure', 'history', 'meta']);
  const app = useApp();
  const binding = useModel((m) => m.binding);
  const selectedPart = useView((v) => v.selectedComponent);
  const [text, setText] = useState(app.settings.gamertag || '');
  const [style, setStyle] = useState('jersey');
  const [part, setPart] = useState('');
  const [fonts, setFonts] = useState<string[]>([]);
  const [custom, setCustom] = useState<string[]>([]);
  useEffect(() => {
    void listFonts().then(setFonts);
    void loadLibraryFonts().then(setCustom);
  }, []);
  const parts = s.doc.kind === 'skin' && binding ? [...binding.components.keys()].sort() : [];
  const placeOn = part || selectedPart || '';
  const layers = textLayers(s);
  const active = s.activeLayer?.type === 'text' ? (s.activeLayer as TextLayer) : null;
  const kit = app.settings.brandingKits[0];

  const add = () => {
    const t = text.trim();
    if (!t) return app.toast('warn', 'Type your text first', 'For example your gamertag or clan tag.');
    const st = TEXT_STYLES.find((x) => x.id === style) ?? TEXT_STYLES[0];
    addStyledText(s, st, t, placeOn || null);
    if (t !== app.settings.gamertag && t.length <= 32) void app.updateSettings({ gamertag: t });
  };

  const loadFont = async () => {
    const files = await api.files.open({ title: 'Load a font file', filters: [{ name: 'Fonts', extensions: ['ttf', 'otf', 'woff', 'woff2'] }] });
    for (const f of files) {
      try {
        const family = f.name.replace(/\.(ttf|otf|woff2?)$/i, '');
        const face = new FontFace(family, f.bytes.slice().buffer);
        await face.load();
        document.fonts.add(face);
        availability.set(family, true);
        await api.library.add('fonts', f.name, f.bytes);
        setCustom((c) => [...new Set([...c, family])]);
        app.toast('ok', `Font “${family}” loaded`, 'It is saved in the app and available for every project on this PC.');
      } catch (err) {
        app.toast('err', `Could not load ${f.name}`, errorMessage(err));
      }
    }
  };

  return (
    <div className="flex h-full flex-col" data-testid="text-panel">
      <PanelTitle title="Text" hint="Your gamertag, clan tag or a number, in a style that fits." />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <div className="space-y-1.5">
          <input className="w-full text-[13px]" placeholder="Your gamertag" maxLength={60} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} data-testid="text-input" />
          <div className="grid grid-cols-3 gap-1">
            {TEXT_STYLES.map((st) => (
              <button key={st.id} onClick={() => setStyle(st.id)} data-testid={`text-style-${st.id}`} title={fontAvailable(pickFont(st)) ? `Font: ${pickFont(st)}` : 'Uses a fallback font on this PC'}
                className={`truncate rounded border px-1 py-1.5 text-[11px] ${style === st.id ? 'border-accent bg-accent/15' : 'border-line hover:border-line2'}`}
                style={{ fontFamily: `"${pickFont(st)}", sans-serif`, fontWeight: st.weight, fontStyle: st.italic ? 'italic' : undefined, letterSpacing: st.spacing / 4 }}>
                {st.label}
              </button>
            ))}
          </div>
          {parts.length > 0 && <Select label="Place on" value={placeOn} onChange={setPart} options={[{ value: '', label: 'Middle of the texture' }, ...parts.map((p) => ({ value: p, label: p }))]} />}
          <Button variant="primary" icon="text" className="w-full" onClick={add} data-testid="add-text">Add text</Button>
          {kit?.members?.length ? (
            <div className="flex flex-wrap gap-1">
              <span className="text-[11px] text-mute">{kit.name}:</span>
              {kit.members.slice(0, 8).map((m) => <Chip key={m} onClick={() => setText(m)}>{m}</Chip>)}
            </div>
          ) : null}
        </div>
        {s.doc.kind === 'camo' && <Note tone="game">On a camo the text repeats wherever the camo shows. For a gamertag in one spot, use a weapon skin.</Note>}

        {layers.length > 0 && (
          <div>
            <div className="mb-1 text-[11px] font-semibold text-mute">Text on the weapon</div>
            <div className="flex flex-wrap gap-1">{layers.map((l) => <Chip key={l.id} active={active?.id === l.id} onClick={() => s.setActiveLayer(l.id)}>{l.text.text.slice(0, 20) || '(empty)'}</Chip>)}</div>
          </div>
        )}
        {active && <TextEditor s={s} l={active} fonts={[...custom, ...fonts]} />}

        <div className="space-y-1 border-t border-line pt-2">
          <div className="text-[11px] text-mute">{custom.length ? `Your fonts: ${custom.join(', ')}` : 'Want a special font? Load a .ttf or .otf file.'}</div>
          <Button small icon="import" onClick={() => void loadFont()}>Load font file</Button>
        </div>
      </div>
    </div>
  );
}

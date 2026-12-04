/**
 * Command registry: every action the menus, the command palette and keyboard shortcuts run.
 * Shortcuts can be remapped in Settings (stored in settings.shortcuts by command id).
 */
import { useApp, useDocs, useTools, useView, type ToolId } from '../state/app';
import { useModel } from '../state/model';
import type { DocSession } from './session';
import * as ops from './layerOps';
import { closeSession, importAsLayerDialog, openDialog, saveSession } from './fileActions';
import { parseColor } from '@shared/document/model';
import { ADJUSTMENT_LABELS } from '@shared/document/adjustments';
import type { Adjustment } from '@shared/document/model';

export interface Command {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  /** needs an open document */
  doc?: boolean;
  /** other words people use for this (searched by the command palette) */
  aliases?: string[];
  run: (s: DocSession | null) => void | Promise<void>;
}

const active = () => useDocs.getState().active();
const dlg = (d: Parameters<ReturnType<typeof useApp.getState>['openDialog']>[0], arg?: unknown) => () => useApp.getState().openDialog(d, arg);
const tool = (t: ToolId) => () => useTools.getState().set({ tool: t });
/** Opens a Quick Create / Creative Studio category (switching from Advanced Studio if needed). */
const category = (c: 'design' | 'colors' | 'parts' | 'graphics' | 'text' | 'finish' | 'brush' | 'preview') => async () => {
  const app = useApp.getState();
  if (app.workspace === 'advanced') app.setWorkspace(c === 'brush' ? 'creative' : 'quick');
  const { useCreative } = await import('../creative/common');
  useCreative.getState().set({ category: c });
};
const finish = (id: 'glossy' | 'worn' | 'matte' | 'scratched' | 'dirt') => async (s: DocSession | null) => {
  if (!s) return;
  await category('finish')();
  const app = useApp.getState();
  const { FINISH_MAP } = await import('@shared/design/spec');
  const def = FINISH_MAP.get(id)!;
  if (def.support === 'specular' && s.doc.kind === 'camo') {
    app.toast('info', `${def.label} needs a weapon skin`, 'Camo slots only change colour in IW4x. Make a weapon skin (Parts → Make a weapon skin) to change shine.');
    return;
  }
  const d = await import('./design');
  const f = { id, amount: def.defaultAmount, seed: Math.floor(Math.random() * 1e6) };
  if (d.findDesign(s)) await d.setFinish(s, f, id);
  else d.setLooseFinish(s, f, id);
  app.toast('ok', def.label, 'Adjust the amount in Finish. Ctrl+Z undoes it.');
};
const scaleUi = (dir: 1 | -1 | 0) => {
  const steps = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
  const cur = useApp.getState().settings.uiScale ?? 1;
  const i = steps.findIndex((x) => x >= cur - 0.001);
  const next = dir === 0 ? 1 : steps[Math.max(0, Math.min(steps.length - 1, (i < 0 ? 2 : i) + dir))];
  void useApp.getState().updateSettings({ uiScale: next });
};

export const COMMANDS: Command[] = [
  // create (plain-language actions, mostly for the palette)
  { id: 'create.quickStart', label: 'Start something new', group: 'Create', aliases: ['new camo', 'new skin', 'quick start', 'begin', 'start'], run: dlg('quick-start') },
  { id: 'create.surprise', label: 'Surprise me (random design)', group: 'Create', doc: true, aliases: ['random', 'randomize', 'randomise', 'shuffle', 'surprise', 'dice'], run: (s) => void import('../creative/DesignPanel').then((m) => m.surprise(s!)) },
  { id: 'create.design', label: 'Choose a design', group: 'Create', doc: true, aliases: ['camo', 'pattern', 'preset', 'template', 'design', 'tiger', 'digital'], run: category('design') },
  { id: 'create.designer', label: 'Smart designer (ideas from your colours)', group: 'Create', doc: true, aliases: ['suggest', 'ideas', 'idea', 'help me design', 'generator'], run: dlg('designer') },
  { id: 'create.mix', label: 'Mix two designs', group: 'Create', doc: true, aliases: ['combine', 'blend', 'mix', 'layer two'], run: dlg('mixer') },
  { id: 'create.reference', label: 'Reference image beside the weapon…', group: 'Create', aliases: ['reference', 'inspiration', 'mood board', 'picture beside', 'look at a picture'], run: () => import('../creative/Reference').then((m) => m.chooseReference()) },
  { id: 'create.colors', label: 'Change colours', group: 'Create', doc: true, aliases: ['recolor', 'recolour', 'colour', 'color', 'palette', 'make it red', 'make it blue', 'make it gold'], run: category('colors') },
  { id: 'create.parts', label: 'Colour single parts', group: 'Create', doc: true, aliases: ['stock', 'magazine', 'scope', 'barrel', 'component', 'part'], run: category('parts') },
  { id: 'create.logo', label: 'Add logo', group: 'Create', doc: true, aliases: ['add logo', 'logo', 'sticker', 'decal', 'emblem', 'image', 'picture on weapon'], run: category('graphics') },
  { id: 'create.text', label: 'Add text or gamertag', group: 'Create', doc: true, aliases: ['gamertag', 'name', 'clan', 'tag', 'text', 'write', 'add name'], run: category('text') },
  { id: 'create.shiny', label: 'Make it shiny', group: 'Create', doc: true, aliases: ['make shiny', 'glossy', 'shine', 'polish', 'chrome', 'gloss'], run: finish('glossy') },
  { id: 'create.matte', label: 'Make it matte', group: 'Create', doc: true, aliases: ['make matte', 'dull', 'no shine', 'flat'], run: finish('matte') },
  { id: 'create.worn', label: 'Make it look worn', group: 'Create', doc: true, aliases: ['make worn', 'wear', 'used', 'battle worn', 'old', 'chipped'], run: finish('worn') },
  { id: 'create.scratched', label: 'Add scratches', group: 'Create', doc: true, aliases: ['scratch', 'scratches', 'scuffs'], run: finish('scratched') },
  { id: 'create.dirty', label: 'Make it dirty', group: 'Create', doc: true, aliases: ['dirt', 'mud', 'grime', 'dirty'], run: finish('dirt') },
  { id: 'create.paint', label: 'Paint by hand', group: 'Create', doc: true, aliases: ['brush', 'draw', 'paint'], run: category('brush') },
  { id: 'create.preview', label: 'Preview from every angle', group: 'Create', doc: true, aliases: ['camera', 'angle', 'look', 'view', 'rotate'], run: category('preview') },
  { id: 'game.put', label: 'Put it in the game', group: 'Create', doc: true, aliases: ['put camo in game', 'use in game', 'apply in game', 'install', 'play with it', 'export'], run: dlg('export-hub') },
  { id: 'create.picture', label: 'Take a picture for sharing', group: 'Create', doc: true, aliases: ['screenshot', 'photo', 'showcase', 'render', 'share'], run: dlg('showcase') },
  { id: 'create.brandKits', label: 'Team brand kits', group: 'Create', aliases: ['team', 'clan colours', 'brand', 'kit', 'squad'], run: dlg('brand-kits') },
  { id: 'game.wardrobe', label: 'Wardrobe (installed camos and profiles)', group: 'Create', aliases: ['installed', 'loadout', 'profile', 'wardrobe', 'uninstall', 'remove from game'], run: dlg('wardrobe') },
  { id: 'help.updates', label: 'Check for updates', group: 'Help', aliases: ['update', 'new version', 'upgrade'], run: dlg('settings', 'updates') },
  { id: 'view.uiBigger', label: 'Interface bigger', group: 'View', shortcut: 'Ctrl+=', aliases: ['zoom in', 'larger text', 'bigger'], run: () => scaleUi(1) },
  { id: 'view.uiSmaller', label: 'Interface smaller', group: 'View', shortcut: 'Ctrl+-', aliases: ['zoom out', 'smaller text'], run: () => scaleUi(-1) },
  { id: 'view.uiReset', label: 'Interface normal size', group: 'View', shortcut: 'Ctrl+0', aliases: ['reset zoom'], run: () => scaleUi(0) },
  // file
  { id: 'file.new', label: 'New camo / texture…', group: 'File', shortcut: 'Ctrl+N', run: dlg('newdoc') },
  { id: 'file.open', label: 'Open…', group: 'File', shortcut: 'Ctrl+O', run: () => openDialog() },
  { id: 'file.place', label: 'Place image as layer…', group: 'File', shortcut: 'Ctrl+Shift+P', doc: true, run: () => importAsLayerDialog() },
  { id: 'file.save', label: 'Save project', group: 'File', shortcut: 'Ctrl+S', doc: true, run: (s) => void saveSession(s!) },
  { id: 'file.saveAs', label: 'Save project as…', group: 'File', shortcut: 'Ctrl+Shift+S', doc: true, run: (s) => void saveSession(s!, true) },
  { id: 'file.export', label: 'Export…', group: 'File', shortcut: 'Ctrl+E', doc: true, run: dlg('export') },
  { id: 'file.install', label: 'Install to game…', group: 'File', shortcut: 'Ctrl+I', doc: true, run: dlg('install') },
  { id: 'file.showcase', label: 'Showcase render…', group: 'File', shortcut: 'Ctrl+Shift+R', doc: true, run: dlg('showcase') },
  { id: 'file.pack', label: 'Create camo pack…', group: 'File', run: dlg('pack') },
  { id: 'file.batch', label: 'Batch export / install…', group: 'File', run: dlg('batch') },
  { id: 'file.versions', label: 'Version history…', group: 'File', doc: true, run: dlg('versions') },
  { id: 'file.recover', label: 'Recover autosaved work…', group: 'File', run: () => import('./fileActions').then((m) => m.checkRecovery()) },
  { id: 'file.close', label: 'Close document', group: 'File', shortcut: 'Ctrl+W', doc: true, run: (s) => void closeSession(s!) },
  { id: 'file.home', label: 'Weapon library (home)', group: 'File', shortcut: 'Ctrl+H', run: () => useApp.getState().setScreen('home') },
  // edit
  { id: 'edit.undo', label: 'Undo', group: 'Edit', shortcut: 'Ctrl+Z', doc: true, run: (s) => s!.undo() },
  { id: 'edit.redo', label: 'Redo', group: 'Edit', shortcut: 'Ctrl+Y', doc: true, run: (s) => s!.redo() },
  { id: 'edit.redo2', label: 'Redo', group: 'Edit', shortcut: 'Ctrl+Shift+Z', doc: true, run: (s) => s!.redo() },
  { id: 'edit.clear', label: 'Clear selected pixels', group: 'Edit', shortcut: 'Delete', doc: true, run: (s) => ops.clearPixels(s!) },
  { id: 'edit.fill', label: 'Fill selection with primary colour', group: 'Edit', shortcut: 'Shift+Backspace', doc: true, run: (s) => ops.fillSelection(s!, parseColor(useTools.getState().primary).slice(0, 3) as [number, number, number]) },
  { id: 'edit.settings', label: 'Settings…', group: 'Edit', shortcut: 'Ctrl+,', run: dlg('settings') },
  { id: 'edit.shortcuts', label: 'Keyboard shortcuts…', group: 'Help', shortcut: 'Ctrl+/', run: dlg('shortcuts') },
  // select
  { id: 'select.all', label: 'Select all', group: 'Select', shortcut: 'Ctrl+A', doc: true, run: (s) => ops.selectAll(s!) },
  { id: 'select.none', label: 'Deselect', group: 'Select', shortcut: 'Ctrl+D', doc: true, run: (s) => ops.deselect(s!) },
  { id: 'select.invert', label: 'Invert selection', group: 'Select', shortcut: 'Ctrl+Shift+I', doc: true, run: (s) => ops.invertSelection(s!) },
  { id: 'select.layer', label: 'Select layer pixels', group: 'Select', doc: true, run: (s) => ops.selectLayerAlpha(s!) },
  { id: 'select.component', label: 'Select the chosen weapon component', group: 'Select', doc: true, run: (s) => selectComponent(s!) },
  // layer
  { id: 'layer.new', label: 'New layer', group: 'Layer', shortcut: 'Ctrl+Shift+N', doc: true, run: (s) => ops.addRasterLayer(s!) },
  { id: 'layer.group', label: 'Group layer', group: 'Layer', shortcut: 'Ctrl+G', doc: true, run: (s) => ops.groupLayers(s!) },
  { id: 'layer.ungroup', label: 'Ungroup', group: 'Layer', shortcut: 'Ctrl+Shift+G', doc: true, run: (s) => ops.ungroup(s!) },
  { id: 'layer.duplicate', label: 'Duplicate layer', group: 'Layer', shortcut: 'Ctrl+J', doc: true, run: (s) => ops.duplicateLayer(s!) },
  { id: 'layer.delete', label: 'Delete layer', group: 'Layer', doc: true, run: (s) => ops.deleteLayer(s!) },
  { id: 'layer.mergeDown', label: 'Merge down', group: 'Layer', shortcut: 'Ctrl+M', doc: true, run: (s) => ops.mergeDown(s!) },
  { id: 'layer.flatten', label: 'Flatten channel', group: 'Layer', doc: true, run: (s) => ops.flattenChannel(s!) },
  { id: 'layer.rasterize', label: 'Rasterize layer', group: 'Layer', doc: true, run: (s) => ops.rasterizeLayer(s!) },
  { id: 'layer.mask', label: 'Add layer mask (from selection)', group: 'Layer', doc: true, run: (s) => ops.addMask(s!, undefined, s!.selection ? 'selection' : 'reveal') },
  { id: 'layer.clip', label: 'Toggle clipping mask', group: 'Layer', shortcut: 'Ctrl+Alt+G', doc: true, run: (s) => s!.activeLayerId && s!.updateLayer(s!.activeLayerId, (l) => { l.clip = !l.clip; }, 'Toggle clipping') },
  { id: 'layer.up', label: 'Bring layer forward', group: 'Layer', shortcut: 'Ctrl+]', doc: true, run: (s) => ops.stepLayer(s!, 1) },
  { id: 'layer.down', label: 'Send layer backward', group: 'Layer', shortcut: 'Ctrl+[', doc: true, run: (s) => ops.stepLayer(s!, -1) },
  ...(Object.keys(ADJUSTMENT_LABELS) as Adjustment['kind'][]).map((k): Command => ({ id: `adjust.${k}`, label: `New adjustment: ${ADJUSTMENT_LABELS[k]}`, group: 'Adjustments', doc: true, run: (s) => ops.addAdjustment(s!, k) })),
  { id: 'layer.fill', label: 'New colour fill layer', group: 'Layer', doc: true, run: (s) => ops.addFill(s!, { kind: 'solid', color: useTools.getState().primary }) },
  { id: 'layer.gradient', label: 'New gradient fill layer', group: 'Layer', doc: true, run: (s) => ops.addFill(s!, { kind: 'gradient', angle: 90, radial: false, stops: [{ pos: 0, color: useTools.getState().primary }, { pos: 1, color: useTools.getState().secondary }] }) },
  ...(Object.keys(ops.FILTER_LABELS) as ops.FilterId[]).map((f): Command => ({ id: `filter.${f}`, label: `Filter: ${ops.FILTER_LABELS[f]}`, group: 'Filters', doc: true, run: (s) => { if (!ops.applyFilter(s!, f, f === 'blur' ? 3 : 1)) useApp.getState().toast('warn', 'Select an unlocked pixel layer first'); } })),
  // tools
  { id: 'tool.move', label: 'Move tool', group: 'Tools', shortcut: 'V', run: tool('move') },
  { id: 'tool.brush', label: 'Brush', group: 'Tools', shortcut: 'B', run: tool('brush') },
  { id: 'tool.eraser', label: 'Eraser', group: 'Tools', shortcut: 'E', run: tool('eraser') },
  { id: 'tool.fill', label: 'Paint bucket', group: 'Tools', shortcut: 'G', run: tool('fill') },
  { id: 'tool.gradient', label: 'Gradient', group: 'Tools', shortcut: 'Shift+G', run: tool('gradient') },
  { id: 'tool.picker', label: 'Colour picker', group: 'Tools', shortcut: 'I', run: tool('picker') },
  { id: 'tool.marquee', label: 'Rectangle select', group: 'Tools', shortcut: 'M', run: tool('select-rect') },
  { id: 'tool.ellipse', label: 'Ellipse select', group: 'Tools', shortcut: 'Shift+M', run: tool('select-ellipse') },
  { id: 'tool.lasso', label: 'Lasso', group: 'Tools', shortcut: 'L', run: tool('lasso') },
  { id: 'tool.wand', label: 'Magic wand', group: 'Tools', shortcut: 'W', run: tool('wand') },
  { id: 'tool.clone', label: 'Clone stamp', group: 'Tools', shortcut: 'S', run: tool('clone') },
  { id: 'tool.text', label: 'Text', group: 'Tools', shortcut: 'T', run: tool('text') },
  { id: 'tool.shape', label: 'Shape', group: 'Tools', shortcut: 'U', run: tool('shape') },
  { id: 'tool.decal', label: 'Decal', group: 'Tools', shortcut: 'K', run: tool('decal') },
  { id: 'tool.component', label: 'Component select', group: 'Tools', shortcut: 'C', run: tool('component') },
  { id: 'tool.swap', label: 'Swap colours', group: 'Tools', shortcut: 'X', run: () => useTools.getState().swap() },
  { id: 'tool.reset', label: 'Default colours', group: 'Tools', shortcut: 'D', run: () => useTools.getState().set({ primary: '#ffffff', secondary: '#000000' }) },
  { id: 'tool.smaller', label: 'Smaller brush', group: 'Tools', shortcut: '[', run: () => useTools.getState().set({ size: Math.max(1, Math.round(useTools.getState().size / 1.2)) }) },
  { id: 'tool.bigger', label: 'Bigger brush', group: 'Tools', shortcut: ']', run: () => useTools.getState().set({ size: Math.min(1000, Math.round(useTools.getState().size * 1.2) + 1) }) },
  { id: 'tool.maskEdit', label: 'Toggle painting on layer mask', group: 'Tools', shortcut: 'Q', run: () => useTools.getState().set({ maskEdit: !useTools.getState().maskEdit }) },
  // view
  { id: 'view.3d', label: 'View: 3D only', group: 'View', shortcut: 'F1', run: () => useApp.getState().setView('3d') },
  { id: 'view.2d', label: 'View: 2D texture only', group: 'View', shortcut: 'F2', run: () => useApp.getState().setView('2d') },
  { id: 'view.split', label: 'View: split 3D + 2D', group: 'View', shortcut: 'F3', run: () => useApp.getState().setView('split') },
  { id: 'view.fit', label: 'Fit texture to view', group: 'View', shortcut: 'F', run: () => window.dispatchEvent(new Event('iw4cs:fit')) },
  { id: 'view.compare', label: 'Toggle original vs edited comparison', group: 'View', shortcut: 'Ctrl+\\', run: () => useView.getState().set({ compare: !useView.getState().compare }) },
  { id: 'view.firstPerson', label: 'Toggle first-person framing', group: 'View', shortcut: 'F4', run: () => useView.getState().set({ firstPerson: !useView.getState().firstPerson }) },
  { id: 'view.panels', label: 'Toggle side panels', group: 'View', shortcut: 'Tab', run: () => { const l = useApp.getState().layout; useApp.getState().setLayout({ leftOpen: !l.leftOpen, rightOpen: !l.rightOpen }); } },
  { id: 'view.weaponModel', label: 'Use the weapon model in 3D (drop imported model)', group: 'View', run: () => useModel.getState().set({ customModel: null }) },
  { id: 'ws.quick', label: 'Mode: Quick Create', group: 'Workspace', run: () => useApp.getState().setWorkspace('quick') },
  { id: 'ws.creative', label: 'Mode: Creative Studio', group: 'Workspace', run: () => useApp.getState().setWorkspace('creative') },
  { id: 'ws.advanced', label: 'Mode: Advanced Studio', group: 'Workspace', run: () => useApp.getState().setWorkspace('advanced') },
  // tools / dialogs
  { id: 'tools.adapt', label: 'Adapt to another weapon…', group: 'Tools', doc: true, run: dlg('adapt') },
  { id: 'tools.templates', label: 'Templates…', group: 'Tools', run: dlg('templates') },
  { id: 'tools.manager', label: 'Installed camos (manager)…', group: 'Tools', run: dlg('manager') },
  { id: 'tools.wizard', label: 'Guided camo wizard…', group: 'Help', run: dlg('wizard') },
  { id: 'tools.setup', label: 'Game setup / rebuild weapon database…', group: 'Tools', run: () => useApp.getState().setScreen('setup') },
  { id: 'help.palette', label: 'Command palette', group: 'Help', shortcut: 'Ctrl+K', run: () => useApp.getState().setPaletteOpen(true) },
  { id: 'help.tour', label: 'Show me around (Quick Create tour)', group: 'Help', aliases: ['tutorial', 'tour', 'how do i', 'guide me', 'getting started', 'help me'], run: () => { const app = useApp.getState(); if (app.screen !== 'editor') { app.toast('info', 'Open a camo or skin first', 'The tour shows the editor. Start something new from the start page.'); return; } app.setWorkspace('quick'); void import('../creative/Tour').then((m) => m.useTour.getState().start(m.QUICK_TOUR)); } },
  { id: 'help.about', label: 'About & licenses', group: 'Help', run: dlg('about') },
  { id: 'help.docs', label: 'User guide', group: 'Help', shortcut: 'F12', run: () => void import('../lib/api').then((m) => m.api.app.openDocs('user-guide')) },
];

function selectComponent(s: DocSession): void {
  const b = useModel.getState().binding;
  const v = useView.getState();
  if (!b || !v.selectedComponent || s.doc.kind !== 'skin') {
    useApp.getState().toast('info', 'Pick a component first', 'Use the Component tool (C) and click a part in the 3D or 2D view.');
    return;
  }
  void import('../state/model').then(({ bakeFor, islandMask }) => {
    const bake = bakeFor(b, s.doc.width, s.doc.height);
    s.bake = bake;
    ops.selectionFromMask(s, islandMask(bake, [...(b.components.get(v.selectedComponent!) ?? []), ...v.highlightIslands]));
  });
}

export function effectiveShortcut(c: Command): string | undefined {
  const custom = useApp.getState().settings.shortcuts[c.id];
  return custom !== undefined ? custom || undefined : c.shortcut;
}

export function eventToShortcut(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  let k = e.key;
  if (k === ' ') k = 'Space';
  else if (k.length === 1) k = k.toUpperCase();
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return parts.join('+');
  // keep symbol keys stable regardless of shift
  const code: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Comma: ',', Slash: '/', Backslash: '\\', Equal: '=', Minus: '-', NumpadAdd: '=', NumpadSubtract: '-' };
  if (code[e.code]) k = code[e.code];
  parts.push(k);
  return parts.join('+');
}

export function runCommand(id: string): void {
  const c = COMMANDS.find((x) => x.id === id);
  if (!c) return;
  const s = active();
  if (c.doc && !s) return;
  void c.run(s);
}

/** Global keyboard handler (ignored while typing in inputs). */
export function installShortcuts(): () => void {
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    const sc = eventToShortcut(e);
    // text fields keep their own undo/redo; only save and the palette work while typing
    if (typing && !/^Ctrl\+(S|K)$/.test(sc)) return;
    if (useApp.getState().dialog && !/^Ctrl\+(S|K)$/.test(sc)) return;
    const c = COMMANDS.find((x) => effectiveShortcut(x) === sc);
    if (!c) return;
    if (useApp.getState().screen !== 'editor' && c.doc) return;
    e.preventDefault();
    runCommand(c.id);
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}

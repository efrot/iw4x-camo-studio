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
  run: (s: DocSession | null) => void | Promise<void>;
}

const active = () => useDocs.getState().active();
const dlg = (d: Parameters<ReturnType<typeof useApp.getState>['openDialog']>[0], arg?: unknown) => () => useApp.getState().openDialog(d, arg);
const tool = (t: ToolId) => () => useTools.getState().set({ tool: t });

export const COMMANDS: Command[] = [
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
  { id: 'ws.beginner', label: 'Workspace: Beginner', group: 'Workspace', run: () => useApp.getState().setWorkspace('beginner') },
  { id: 'ws.advanced', label: 'Workspace: Advanced', group: 'Workspace', run: () => useApp.getState().setWorkspace('advanced') },
  { id: 'ws.paint3d', label: 'Workspace: 3D painting', group: 'Workspace', run: () => useApp.getState().setWorkspace('paint3d') },
  { id: 'ws.texture', label: 'Workspace: Texture editing', group: 'Workspace', run: () => useApp.getState().setWorkspace('texture') },
  // tools / dialogs
  { id: 'tools.adapt', label: 'Adapt to another weapon…', group: 'Tools', doc: true, run: dlg('adapt') },
  { id: 'tools.templates', label: 'Templates…', group: 'Tools', run: dlg('templates') },
  { id: 'tools.manager', label: 'Installed camos (manager)…', group: 'Tools', run: dlg('manager') },
  { id: 'tools.wizard', label: 'Guided camo wizard…', group: 'Help', run: dlg('wizard') },
  { id: 'tools.setup', label: 'Game setup / rebuild weapon database…', group: 'Tools', run: () => useApp.getState().setScreen('setup') },
  { id: 'help.palette', label: 'Command palette', group: 'Help', shortcut: 'Ctrl+K', run: () => useApp.getState().setPaletteOpen(true) },
  { id: 'help.about', label: 'About & licenses', group: 'Help', run: dlg('about') },
  { id: 'help.docs', label: 'User guide', group: 'Help', shortcut: 'F12', run: () => void import('../lib/api').then((m) => m.api.app.openDocs('USER_GUIDE.md')) },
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
  const code: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Comma: ',', Slash: '/', Backslash: '\\' };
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

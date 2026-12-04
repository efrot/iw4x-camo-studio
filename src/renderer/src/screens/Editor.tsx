/** The editor shell: menus, document tabs, workspaces, resizable panels, 3D/2D views, status bar. */
import { useMemo } from 'react';
import { WORKSPACES, useApp, useDocs, useUi, useView, type LeftTab, type RightTab } from '../state/app';
import { useModel } from '../state/model';
import { COMMANDS, effectiveShortcut, runCommand } from '../engine/commands';
import { closeSession } from '../engine/fileActions';
import { useSessionTick } from '../engine/hooks';
import type { DocSession } from '../engine/session';
import { Viewport3D } from '../viewport/Viewport3D';
import { Canvas2D } from '../editor/Canvas2D';
import { ReferenceWindow } from '../creative/Reference';
import { TourOffer } from '../creative/Tour';
import { Toolbox, ToolOptions } from '../editor/Tools';
import { LayersPanel } from '../panels/LayersPanel';
import { PropertiesPanel } from '../panels/PropertiesPanel';
import { GeneratorPanel } from '../panels/GeneratorPanel';
import { DecalsPanel, HistoryPanel, WeaponPanel } from '../panels/MiscPanels';
import { BusyBadge, CategoryPanel, CategoryRail, NextSteps } from '../creative/CreativeShell';
import { DesignPanel } from '../creative/DesignPanel';
import { UpdateBanner } from '../dialogs/Updates';
import { Button, DropdownMenu, IconButton, ResizeHandle, Tabs, cx, type MenuItem } from '../ui/kit';
import { Icon } from '../ui/icons';

const MENU_GROUPS: { label: string; groups: string[] }[] = [
  { label: 'File', groups: ['File'] },
  { label: 'Create', groups: ['Create'] },
  { label: 'Edit', groups: ['Edit'] },
  { label: 'Select', groups: ['Select'] },
  { label: 'Layer', groups: ['Layer', 'Adjustments'] },
  { label: 'Filter', groups: ['Filters'] },
  { label: 'View', groups: ['View', 'Workspace'] },
  { label: 'Tools', groups: ['Tools'] },
  { label: 'Help', groups: ['Help'] },
];

function menuItems(groups: string[], hasDoc: boolean): MenuItem[] {
  const out: MenuItem[] = [];
  groups.forEach((g, gi) => {
    if (gi) out.push({ separator: true });
    for (const c of COMMANDS.filter((x) => x.group === g && !x.id.startsWith('tool.') && x.id !== 'edit.redo2'))
      out.push({ label: c.label, shortcut: effectiveShortcut(c), disabled: !!c.doc && !hasDoc, onClick: () => runCommand(c.id) });
    if (g === 'Tools') for (const c of COMMANDS.filter((x) => x.group === 'Tools' && x.id.startsWith('tool.') && ['tool.swap', 'tool.reset', 'tool.maskEdit'].includes(x.id))) out.push({ label: c.label, shortcut: effectiveShortcut(c), onClick: () => runCommand(c.id) });
  });
  return out;
}

function DocTabs() {
  const { sessions, activeId, setActive } = useDocs();
  useDocs((d) => d.tick);
  return (
    <div className="flex h-8 shrink-0 items-end gap-0.5 overflow-x-auto border-b border-line bg-bg px-1" data-testid="doc-tabs">
      {sessions.map((s) => <DocTab key={s.id} s={s} active={s.id === activeId} onSelect={() => setActive(s.id)} />)}
      <button className="mb-1 ml-1 flex h-6 w-6 items-center justify-center rounded text-mute hover:bg-panel3 hover:text-fg" title="New (Ctrl+N)" onClick={() => runCommand('file.new')}>
        <Icon name="plus" size={13} />
      </button>
    </div>
  );
}

function DocTab({ s, active, onSelect }: { s: DocSession; active: boolean; onSelect: () => void }) {
  useSessionTick(s, ['meta', 'history']);
  return (
    <div className={cx('group flex h-7 max-w-56 items-center gap-1.5 rounded-t-md border border-b-0 px-2.5', active ? 'border-line bg-panel text-fg' : 'border-transparent text-mute hover:bg-panel2')} onClick={onSelect} onAuxClick={(e) => e.button === 1 && void closeSession(s)} title={s.filePath ?? s.doc.name}>
      <Icon name={s.doc.kind === 'camo' ? 'palette' : 'weapon'} size={12} className={active ? 'text-accent' : ''} />
      <span className="truncate">{s.doc.name}</span>
      {s.dirty && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" title="Unsaved changes" />}
      <button className="ml-0.5 rounded p-0.5 opacity-0 hover:bg-panel3 group-hover:opacity-100" onClick={(e) => { e.stopPropagation(); void closeSession(s); }} aria-label="Close document">
        <Icon name="close" size={11} />
      </button>
    </div>
  );
}

function StatusBar({ s }: { s: DocSession }) {
  useSessionTick(s, ['meta', 'history', 'selection', 'structure']);
  const progress = useApp((a) => a.progress);
  const binding = useModel((m) => m.binding);
  const view = useView();
  const sel = s.selection?.bounds;
  return (
    <div className="flex h-6 shrink-0 items-center gap-4 border-t border-line bg-panel px-3 text-[11px] text-mute" data-testid="status-bar">
      <span>{s.doc.kind === 'camo' ? `Camo tile → ${s.doc.target.image ?? 'no target'}` : `Texture → ${s.doc.target.image ?? 'no target'}`}</span>
      <span>{s.doc.width}×{s.doc.height}</span>
      <span>{s.layerCount()} layers</span>
      {sel && <span>Selection {sel.w}×{sel.h}</span>}
      {view.selectedComponent && <span className="text-accent">Component: {view.selectedComponent}</span>}
      {binding && <span className="truncate">{binding.generic ? 'Generic model' : binding.label}</span>}
      <div className="flex-1" />
      {progress && (
        <span className="flex items-center gap-2 text-accent">
          <span className="h-2 w-2 animate-pulse rounded-full bg-accent" />
          {progress.stage}{progress.progress >= 0 ? ` ${Math.round(progress.progress * 100)}%` : ''}
        </span>
      )}
      <span>{s.dirty ? (s.autosavedAt ? `Unsaved · autosaved ${new Date(s.autosavedAt).toLocaleTimeString()}` : 'Unsaved changes') : s.filePath ? 'Saved' : 'Not saved yet'}</span>
    </div>
  );
}

export function Editor() {
  const s = useDocs((d) => d.sessions.find((x) => x.id === d.activeId) ?? null);
  const { layout, setLayout, view, setView, workspace, setWorkspace, openDialog } = useApp();
  const ui = useUi();
  const hasDoc = !!s;
  const quick = workspace === 'quick';
  const creative = workspace === 'creative';
  const advanced = workspace === 'advanced';
  // Quick Create shows a short File / Create / Help menu; the studios show everything
  const menus = useMemo(() => MENU_GROUPS.filter((m) => advanced || ['File', 'Create', 'View', 'Help'].includes(m.label)).map((m) => ({ ...m, items: menuItems(m.groups, hasDoc) })), [hasDoc, advanced]);
  const leftTabs: { id: LeftTab; label: string; icon: 'weapon' | 'sparkle' | 'decal' | 'palette' }[] = [
    { id: 'design', label: 'Designs', icon: 'palette' },
    { id: 'weapon', label: 'Weapon', icon: 'weapon' },
    { id: 'generator', label: 'Generate', icon: 'sparkle' },
    { id: 'decals', label: 'Decals', icon: 'decal' },
  ];
  const rightTabs: { id: RightTab; label: string; icon: 'layers' | 'adjust' | 'history' }[] = [
    { id: 'layers', label: 'Layers', icon: 'layers' },
    { id: 'properties', label: 'Properties', icon: 'adjust' },
    { id: 'history', label: 'History', icon: 'history' },
  ];
  const leftTab = ui.leftTab === 'library' ? 'weapon' : ui.leftTab;
  const panelWidth = Math.max(quick || creative ? 320 : 200, layout.left);

  return (
    <div className="flex h-full flex-col" data-testid="editor">
      {/* menu bar */}
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line bg-panel px-2">
        <button className="mr-1 flex items-center gap-2 rounded px-1.5 py-1 hover:bg-panel3" onClick={() => useApp.getState().setScreen('home')} title="Weapon library (Ctrl+H)">
          <span className="flex h-6 w-6 items-center justify-center rounded bg-accent text-black"><Icon name="palette" size={15} /></span>
          <span className="text-[13px] font-semibold tracking-tight">Camo Studio</span>
        </button>
        {menus.map((m) => <DropdownMenu key={m.label} label={m.label} items={m.items} testId={`menu-${m.label.toLowerCase()}`} />)}
        <div className="mx-2 h-5 w-px bg-line" />
        <div className="flex items-center rounded-md bg-bg p-0.5" role="tablist" aria-label="Mode">
          {WORKSPACES.map((w) => (
            <button key={w.id} role="tab" aria-selected={workspace === w.id} title={w.title} onClick={() => setWorkspace(w.id)} data-testid={`ws-${w.id}`} className={cx('h-6 rounded px-2.5 text-[11px] focus-ring', workspace === w.id ? 'bg-panel3 text-fg' : 'text-mute hover:text-fg')}>{w.label}</button>
          ))}
        </div>
        <div className="flex-1" />
        <div className={cx('flex items-center rounded-md bg-bg p-0.5', quick && 'hidden')}>
          <IconButton icon="cube" title="3D only (F1)" active={view === '3d'} onClick={() => setView('3d')} className="h-6 w-7" />
          <IconButton icon="split" title="Split 3D + 2D (F3)" active={view === 'split'} onClick={() => setView('split')} className="h-6 w-7" />
          <IconButton icon="image" title="2D texture only (F2)" active={view === '2d'} onClick={() => setView('2d')} className="h-6 w-7" />
        </div>
        <IconButton icon="command" title="Command palette (Ctrl+K)" onClick={() => useApp.getState().setPaletteOpen(true)} />
        <IconButton icon="undo" title="Undo (Ctrl+Z)" disabled={!s?.history.canUndo} onClick={() => s?.undo()} />
        <IconButton icon="redo" title="Redo (Ctrl+Y)" disabled={!s?.history.canRedo} onClick={() => s?.redo()} />
        <Button icon="save" disabled={!s} onClick={() => runCommand('file.save')} title="Save project (Ctrl+S)">Save</Button>
        {advanced && <Button icon="export" disabled={!s} onClick={() => openDialog('export')} data-testid="open-export">Export</Button>}
        {advanced && <Button icon="install" disabled={!s} onClick={() => openDialog('install')} data-testid="open-install">Install</Button>}
        <Button variant="primary" icon="install" disabled={!s} onClick={() => openDialog('export-hub')} data-testid="open-export-hub" title="Check it and put it in the game, share it or export it">Put in game</Button>
      </div>
      <UpdateBanner />
      <DocTabs />
      {s && advanced && <ToolOptions />}
      <div className="flex min-h-0 flex-1">
        {s && advanced && <Toolbox />}
        {s && !advanced && <CategoryRail mode={quick ? 'quick' : 'creative'} />}
        {s && layout.leftOpen && (
          <>
            <div className="flex min-h-0 shrink-0 flex-col border-r border-line bg-panel" style={{ width: panelWidth }} data-testid="left-panel">
              {!advanced ? (
                <>
                  {quick && <TourOffer />}
                  <div className="min-h-0 flex-1"><CategoryPanel s={s} mode={quick ? 'quick' : 'creative'} /></div>
                </>
              ) : (
                <>
                  <Tabs value={leftTab} tabs={leftTabs} onChange={(t) => ui.set({ leftTab: t })} />
                  <div className="min-h-0 flex-1">
                    {leftTab === 'design' && <DesignPanel s={s} />}
                    {leftTab === 'weapon' && <WeaponPanel s={s} />}
                    {leftTab === 'generator' && <GeneratorPanel s={s} />}
                    {leftTab === 'decals' && <DecalsPanel />}
                  </div>
                </>
              )}
            </div>
            <ResizeHandle dir="x" onDelta={(d) => setLayout({ left: layout.left + d })} />
          </>
        )}
        <div className="relative flex min-w-0 flex-1 flex-col">
          {s && !advanced && (
            <div className="pointer-events-none absolute bottom-16 left-0 right-0 z-10 flex flex-col items-center gap-1.5">
              <BusyBadge />
              <NextSteps s={s} />
            </div>
          )}
          {s && <ReferenceWindow />}
          {!s ? (
            <div className="flex flex-1 items-center justify-center text-mute">No document open.</div>
          ) : view === 'split' ? (
            <SplitView s={s} />
          ) : view === '3d' ? (
            <Viewport3D session={s} />
          ) : (
            <Canvas2D session={s} />
          )}
        </div>
        {s && layout.rightOpen && !quick && (
          <>
            <ResizeHandle dir="x" onDelta={(d) => setLayout({ right: layout.right - d })} />
            <div className="flex min-h-0 shrink-0 flex-col border-l border-line bg-panel" style={{ width: layout.right }}>
              {creative ? (
                <LayersPanel s={s} />
              ) : (
                <>
                  <Tabs value={ui.rightTab} tabs={rightTabs} onChange={(t) => ui.set({ rightTab: t })} />
                  <div className="min-h-0 flex-1">
                    {ui.rightTab === 'layers' && <LayersPanel s={s} />}
                    {ui.rightTab === 'properties' && <PropertiesPanel s={s} />}
                    {ui.rightTab === 'history' && <HistoryPanel s={s} />}
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>
      {s && <StatusBar s={s} />}
    </div>
  );
}

function SplitView({ s }: { s: DocSession }) {
  const { layout, setLayout } = useApp();
  return (
    <div className="flex min-h-0 flex-1" id="split-view">
      <div className="min-w-0" style={{ width: `${layout.split * 100}%` }}>
        <Viewport3D session={s} />
      </div>
      <ResizeHandle dir="x" onDelta={(d) => { const el = document.getElementById('split-view'); if (el) setLayout({ split: layout.split + d / el.clientWidth }); }} />
      <div className="min-w-0 flex-1 border-l border-line">
        <Canvas2D session={s} />
      </div>
    </div>
  );
}

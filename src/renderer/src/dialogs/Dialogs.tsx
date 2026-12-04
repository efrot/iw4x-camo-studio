/** Renders the open dialog, plus the command palette, toasts, progress and drag-and-drop overlay. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, useDocs } from '../state/app';
import { COMMANDS, effectiveShortcut, runCommand } from '../engine/commands';
import { droppedFiles } from '../engine/fileActions';
import { importFiles } from '../engine/importers';
import { errorMessage } from '../lib/api';
import { ExportDialog, InstallDialog, ManagerDialog } from './ExportInstall';
import { AdaptDialog, ShowcaseDialog } from './ShowcaseAdapt';
import { NewDocDialog, TemplatesDialog, WizardDialog } from './NewDialogs';
import { AboutDialog, BatchDialog, ImportReportDialog, PackDialog, PackOpenDialog, RecoveryDialog, SettingsDialog, ShortcutsDialog, VersionsDialog } from './MiscDialogs';
import { Kbd, Progress, cx } from '../ui/kit';
import { DESIGN_PRESETS, searchDesigns } from '@shared/design/presets';
import { pickDesign } from '../creative/DesignPanel';
import { dropHandlerFor } from '../creative/common';
import { DesignerDialog, MixerDialog } from '../creative/DesignerDialogs';
import { ExportHubDialog } from './ExportHub';
import { QuickStartDialog } from '../creative/QuickStart';
import { BrandKitsDialog, WardrobeDialog } from './Wardrobe';
import { Icon } from '../ui/icons';

export function Dialogs() {
  const dialog = useApp((a) => a.dialog);
  const arg = useApp((a) => a.dialogArg);
  const close = useApp((a) => a.closeDialog);
  switch (dialog) {
    case 'export': return <ExportDialog onClose={close} />;
    case 'install': return <InstallDialog onClose={close} />;
    case 'manager': return <ManagerDialog onClose={close} />;
    case 'showcase': return <ShowcaseDialog onClose={close} />;
    case 'adapt': return <AdaptDialog onClose={close} />;
    case 'newdoc': return <NewDocDialog onClose={close} />;
    case 'wizard': return <WizardDialog onClose={close} />;
    case 'templates': return <TemplatesDialog onClose={close} />;
    case 'settings': return <SettingsDialog onClose={close} />;
    case 'shortcuts': return <ShortcutsDialog onClose={close} />;
    case 'recovery': return <RecoveryDialog onClose={close} arg={arg} />;
    case 'versions': return <VersionsDialog onClose={close} />;
    case 'pack': return <PackDialog onClose={close} />;
    case 'pack-open': return <PackOpenDialog onClose={close} arg={arg} />;
    case 'batch': return <BatchDialog onClose={close} />;
    case 'import-report': return <ImportReportDialog onClose={close} arg={arg} />;
    case 'about': return <AboutDialog onClose={close} />;
    case 'designer': return <DesignerDialog onClose={close} />;
    case 'mixer': return <MixerDialog onClose={close} />;
    case 'export-hub': return <ExportHubDialog onClose={close} />;
    case 'quick-start': return <QuickStartDialog onClose={close} arg={arg} />;
    case 'brand-kits': return <BrandKitsDialog onClose={close} />;
    case 'wardrobe': return <WardrobeDialog onClose={close} />;
    case 'updates': return <SettingsDialog onClose={close} />;
    default: return null;
  }
}

/** Fuzzy-ish match: every query word must appear in the label or group. */
function matches(q: string, text: string): boolean {
  const t = text.toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => t.includes(w));
}

export function CommandPalette() {
  const open = useApp((a) => a.paletteOpen);
  // mounted per opening, so every opening starts with an empty query
  return open ? <PaletteBody /> : null;
}

interface PaletteItem {
  key: string;
  kind: 'command' | 'design' | 'weapon';
  group: string;
  label: string;
  hint?: string;
  shortcut?: string;
  run(): void;
}

function PaletteBody() {
  const setOpen = useApp((a) => a.setPaletteOpen);
  const index = useApp((a) => a.index);
  const hasDoc = useDocs((d) => !!d.activeId);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const items = useMemo<PaletteItem[]>(() => {
    const ql = q.trim().toLowerCase();
    const cmds = COMMANDS.filter((c) => c.id !== 'edit.redo2' && (!c.doc || hasDoc) && (!ql || matches(ql, `${c.group} ${c.label} ${(c.aliases ?? []).join(' ')}`)));
    // an alias typed in full ranks first ("make shiny", "put camo in game")
    const exact = (c: (typeof COMMANDS)[number]) => {
      if (!ql) return 0;
      const al = c.aliases ?? [];
      if (al.includes(ql)) return 0;
      if (c.label.toLowerCase().startsWith(ql)) return 1;
      if (al.some((x) => x.startsWith(ql) || ql.includes(x))) return 2;
      return 3;
    };
    cmds.sort((a, b) => exact(a) - exact(b));
    const out: PaletteItem[] = cmds.slice(0, 40).map((c) => ({ key: c.id, kind: 'command', group: c.group, label: c.label, shortcut: effectiveShortcut(c), run: () => runCommand(c.id) }));
    if (ql.length >= 2) {
      if (hasDoc)
        for (const p of searchDesigns(ql, DESIGN_PRESETS).slice(0, 6))
          out.push({ key: `design:${p.id}`, kind: 'design', group: 'Design', label: p.name, hint: p.tags.slice(0, 3).join(', '), run: () => { const s = useDocs.getState().active(); if (s) void pickDesign(s, p.spec); } });
      for (const w of (index?.weapons ?? []).filter((w) => w.displayName.toLowerCase().includes(ql) || w.id.toLowerCase().includes(ql)).slice(0, 5))
        out.push({ key: `weapon:${w.id}`, kind: 'weapon', group: 'Weapon', label: w.displayName, hint: `${w.camoSlots.length} camos`, run: () => useApp.getState().openDialog('quick-start', { weaponId: w.id }) });
    }
    return out.slice(0, 60);
  }, [q, hasDoc, index]);
  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [sel]);
  const run = (it: PaletteItem) => {
    setOpen(false);
    setTimeout(() => it.run(), 0);
  };
  return (
    <div className="fixed inset-0 z-[60] flex justify-center bg-black/40 pt-[12vh]" onPointerDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="anim-in flex h-fit max-h-[60vh] w-[560px] flex-col overflow-hidden rounded-lg border border-line2 bg-panel shadow-2xl" role="dialog" aria-label="Command palette" data-testid="palette">
        <div className="flex items-center gap-2 border-b border-line px-3">
          <Icon name="search" className="text-dim" />
          <input autoFocus className="h-11 flex-1 !border-0 !bg-transparent text-[14px] !outline-none !ring-0" placeholder="What do you want to do? e.g. “add logo”, “make shiny”, “tiger”, “intervention”" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(items.length - 1, sel + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(0, sel - 1)); }
              else if (e.key === 'Enter' && items[sel]) run(items[sel]);
              else if (e.key === 'Escape') setOpen(false);
            }} />
        </div>
        <div className="overflow-y-auto py-1" ref={listRef}>
          {items.length === 0 && <div className="px-4 py-3 text-mute">Nothing found. Try other words, like “colour”, “logo” or a weapon name.</div>}
          {items.map((c, i) => (
            <button key={c.key} data-i={i} data-testid={`palette-item-${c.key}`} onMouseEnter={() => setSel(i)} onClick={() => run(c)} className={cx('flex h-8 w-full items-center gap-3 px-4 text-left', i === sel && 'bg-accent/15')}>
              <span className={cx('w-24 shrink-0 text-[11px]', c.kind === 'command' ? 'text-dim' : 'text-accent')}>{c.group}</span>
              <span className="flex-1 truncate">{c.label}{c.hint && <span className="ml-2 text-[11px] text-dim">{c.hint}</span>}</span>
              {c.shortcut && <Kbd>{c.shortcut}</Kbd>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Toasts() {
  const toasts = useApp((a) => a.toasts);
  const dismiss = useApp((a) => a.dismissToast);
  const progress = useApp((a) => a.progress);
  const icon = { info: 'info', ok: 'check', warn: 'warn', err: 'warn' } as const;
  const color = { info: 'text-accent', ok: 'text-ok', warn: 'text-warn', err: 'text-err' };
  return (
    <div className="pointer-events-none fixed bottom-8 right-3 z-[70] flex w-80 flex-col gap-2" aria-live="polite">
      {progress && (
        <div className="pointer-events-auto rounded-md border border-line2 bg-panel2 p-3 shadow-xl">
          <Progress value={progress.progress} label={`${progress.stage}${progress.detail ? ` — ${progress.detail}` : ''}`} />
        </div>
      )}
      {toasts.map((t) => (
        <div key={t.id} role={t.kind === 'err' ? 'alert' : 'status'} className="anim-in pointer-events-auto flex gap-2 rounded-md border border-line2 bg-panel2 p-3 shadow-xl" data-testid={`toast-${t.kind}`}>
          <Icon name={icon[t.kind]} className={cx('mt-0.5 shrink-0', color[t.kind])} />
          <div className="min-w-0 flex-1">
            <div className="font-medium">{t.text}</div>
            {t.detail && <div className="break-words text-[11px] text-mute">{t.detail}</div>}
          </div>
          <button className="self-start text-dim hover:text-fg" onClick={() => dismiss(t.id)} aria-label="Dismiss"><Icon name="close" size={12} /></button>
        </div>
      ))}
    </div>
  );
}

/** Window-wide drag and drop: files are sniffed by content and routed to the right importer. */
export function DropZone() {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current++;
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (!depth.current) setOver(false);
    };
    const overFn = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
    };
    const drop = async (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setOver(false);
      const files = e.dataTransfer?.files;
      if (!files?.length) return;
      // a panel that asked for drops (logo, palette image…) gets them first
      const target = dropHandlerFor(e.target);
      if (target) {
        try {
          await target([...files], e);
        } catch (err) {
          useApp.getState().toast('err', 'Could not use the dropped file', errorMessage(err));
        }
        return;
      }
      const asLayer = e.shiftKey || (e.target as HTMLElement | null)?.closest?.('[data-drop-layer]') != null;
      try {
        await importFiles(await droppedFiles(files), { asLayer });
      } catch (err) {
        useApp.getState().toast('err', 'Import failed', errorMessage(err));
      }
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overFn);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', overFn);
      window.removeEventListener('drop', drop);
    };
  }, []);
  if (!over) return null;
  const hasDoc = !!useDocs.getState().activeId;
  return (
    <div className="pointer-events-none fixed inset-0 z-[80] flex items-center justify-center bg-accent/10 ring-4 ring-inset ring-accent/70">
      <div className="rounded-lg border border-accent bg-panel px-6 py-4 text-center shadow-2xl">
        <Icon name="import" size={28} className="mx-auto mb-2 text-accent" />
        <div className="text-[14px] font-semibold">Drop to import</div>
        <div className="text-[11px] text-mute">Projects, packs, PSD/PSB, images, DDS/IWI, IWD/ZIP and 3D models{hasDoc ? ' · images become layers of the open document' : ''}</div>
      </div>
    </div>
  );
}

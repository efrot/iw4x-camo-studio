/** Shared state and small components of the Quick Create / Creative Studio panels. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import type { DesignSpec } from '@shared/design/spec';
import type { RandomLevel, RandomLocks } from '@shared/design/designer';
import { designThumb } from '../engine/design';
import { useApp } from '../state/app';
import { errorMessage } from '../lib/api';
import { cx } from '../ui/kit';
import { Icon, type IconName } from '../ui/icons';

export type Category = 'design' | 'colors' | 'parts' | 'graphics' | 'text' | 'finish' | 'brush' | 'preview';

export const CATEGORIES: { id: Category; label: string; icon: IconName; hint: string; quick: boolean }[] = [
  { id: 'design', label: 'Design', icon: 'sparkle', hint: 'Pick a ready-made design or let the app suggest one', quick: true },
  { id: 'colors', label: 'Colours', icon: 'droplet', hint: 'Change the colours of your design', quick: true },
  { id: 'parts', label: 'Parts', icon: 'part', hint: 'Colour single parts of the weapon (weapon skins)', quick: true },
  { id: 'graphics', label: 'Graphics', icon: 'decal', hint: 'Add your logo or a sticker', quick: true },
  { id: 'text', label: 'Text', icon: 'text', hint: 'Add your gamertag or clan name', quick: true },
  { id: 'finish', label: 'Finish', icon: 'finish', hint: 'Wear, scratches, metal and other surface effects', quick: true },
  { id: 'brush', label: 'Paint', icon: 'brush', hint: 'Paint by hand on the weapon or the flat texture', quick: false },
  { id: 'preview', label: 'Preview', icon: 'camera', hint: 'Look at it from every angle, compare, take a picture', quick: true },
];

interface CreativeState {
  category: Category;
  busy: string | null;
  level: RandomLevel;
  locks: RandomLocks;
  /** what just happened, for the contextual suggestions */
  lastAction: 'design' | 'logo' | 'colors' | 'part' | 'text' | 'finish' | 'import-psd' | null;
  set(p: Partial<Omit<CreativeState, 'set' | 'run'>>): void;
  /** runs an async action with a busy label and error toast */
  run<T>(label: string, fn: () => Promise<T>): Promise<T | undefined>;
}

export const useCreative = create<CreativeState>((set, get) => ({
  category: 'design',
  busy: null,
  level: 'balanced',
  locks: {},
  lastAction: null,
  set: (p) => set(p),
  run: async (label, fn) => {
    set({ busy: label });
    try {
      return await fn();
    } catch (err) {
      useApp.getState().toast('err', `${label} failed`, errorMessage(err));
      return undefined;
    } finally {
      if (get().busy === label) set({ busy: null });
    }
  },
}));

/** A design thumbnail that only renders once it scrolls into view. */
export function DesignThumb({ spec, size = 96, className }: { spec: DesignSpec; size?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const key = JSON.stringify([spec.base, spec.overlay]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setVisible(true), { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let live = true;
    void designThumb(spec, size).then((u) => live && setUrl(u)).catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, key, size]);
  return (
    <div ref={ref} className={cx('overflow-hidden bg-panel3', className)}>
      {url ? <img src={url} alt="" className="h-full w-full object-cover" draggable={false} /> : <div className="h-full w-full animate-pulse bg-panel3" />}
    </div>
  );
}

export function Swatch({ color, onClick, active, title, size = 'md', children }: { color: string; onClick?: () => void; active?: boolean; title?: string; size?: 'sm' | 'md' | 'lg'; children?: ReactNode }) {
  const dim = size === 'sm' ? 'h-5 w-5' : size === 'lg' ? 'h-10 w-10' : 'h-7 w-7';
  return (
    <button type="button" title={title ?? color} onClick={onClick} className={cx(dim, 'relative shrink-0 rounded-md border focus-ring', active ? 'border-accent ring-2 ring-accent/60' : 'border-black/40 hover:border-white/40')} style={{ background: color }}>
      {children}
    </button>
  );
}

export function PaletteStrip({ colors, className }: { colors: string[]; className?: string }) {
  return (
    <div className={cx('flex h-4 overflow-hidden rounded', className)}>
      {colors.map((c, i) => <span key={i} className="flex-1" style={{ background: c }} />)}
    </div>
  );
}

export function Chip({ active, onClick, children, testId, title }: { active?: boolean; onClick: () => void; children: ReactNode; testId?: string; title?: string }) {
  return (
    <button type="button" onClick={onClick} title={title} data-testid={testId} className={cx('shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] focus-ring', active ? 'border-accent bg-accent/15 text-fg' : 'border-line text-mute hover:border-line2 hover:text-fg')}>
      {children}
    </button>
  );
}

export function PanelTitle({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-2 border-b border-line px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold">{title}</div>
        {hint && <div className="text-[11px] text-mute">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

/** A plain-language note; tone "game" marks statements about what shows in the game. */
export function Note({ children, tone = 'info', icon }: { children: ReactNode; tone?: 'info' | 'warn' | 'game'; icon?: IconName }) {
  return (
    <div className={cx('flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-[11px]', tone === 'warn' ? 'border-warn/40 bg-warn/10 text-warn' : tone === 'game' ? 'border-ok/30 bg-ok/10 text-fg' : 'border-line bg-panel2 text-mute')}>
      <Icon name={icon ?? (tone === 'warn' ? 'warn' : tone === 'game' ? 'check' : 'info')} size={12} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Big friendly tile button used for primary choices. */
export function BigChoice({ icon, title, children, onClick, testId, recommended, disabled }: { icon: IconName; title: string; children?: ReactNode; onClick: () => void; testId?: string; recommended?: boolean; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} data-testid={testId} className={cx('group relative flex w-full items-start gap-3 rounded-lg border bg-panel2 p-3 text-left transition-colors focus-ring disabled:opacity-40', recommended ? 'border-accent/60' : 'border-line hover:border-line2')}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent/15 text-accent"><Icon name={icon} size={18} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-[13px] font-semibold">{title}{recommended && <span className="rounded bg-accent px-1.5 text-[10px] font-bold text-black">Recommended</span>}</span>
        {children && <span className="mt-0.5 block text-[11px] text-mute">{children}</span>}
      </span>
    </button>
  );
}

// ---------------------------------------------------------------- targeted drag & drop

type DropHandler = (files: File[], e: DragEvent) => void | Promise<void>;
const dropHandlers = new Map<string, DropHandler>();

/** Elements with data-drop="<name>" route dropped files to the handler registered under that name. */
export function useDropTarget(name: string, fn: DropHandler): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const h: DropHandler = (f, e) => ref.current(f, e);
    dropHandlers.set(name, h);
    return () => {
      if (dropHandlers.get(name) === h) dropHandlers.delete(name);
    };
  }, [name]);
}

export function dropHandlerFor(target: EventTarget | null): DropHandler | null {
  const el = (target as HTMLElement | null)?.closest?.('[data-drop]') as HTMLElement | null;
  const name = el?.dataset.drop;
  return name ? dropHandlers.get(name) ?? null : null;
}

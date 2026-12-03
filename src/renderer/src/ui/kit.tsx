/** Shared UI building blocks (dark theme, orange accent). */
import { useEffect, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from 'react';
import { Icon, type IconName } from './icons';

export function cx(...c: (string | false | null | undefined)[]): string {
  return c.filter(Boolean).join(' ');
}

type BtnVariant = 'primary' | 'default' | 'ghost' | 'danger' | 'subtle';
export function Button({ variant = 'default', icon, children, className, small, ...rest }: { variant?: BtnVariant; icon?: IconName; small?: boolean } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const v: Record<BtnVariant, string> = {
    primary: 'bg-accent text-black hover:bg-accent2 font-semibold',
    default: 'bg-panel3 hover:bg-line2 border border-line2',
    ghost: 'hover:bg-panel3',
    danger: 'bg-err/15 text-err border border-err/40 hover:bg-err/25',
    subtle: 'bg-panel2 hover:bg-panel3 border border-line',
  };
  return (
    <button
      type="button"
      className={cx('focus-ring inline-flex items-center justify-center gap-1.5 rounded-[5px] whitespace-nowrap transition-colors disabled:opacity-40 disabled:pointer-events-none', small ? 'h-6 px-2 text-[11px]' : 'h-7 px-3', v[variant], className)}
      {...rest}
    >
      {icon && <Icon name={icon} size={small ? 13 : 14} />}
      {children}
    </button>
  );
}

export function IconButton({ icon, title, active, className, size = 16, ...rest }: { icon: IconName; title: string; active?: boolean; size?: number } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={cx('focus-ring inline-flex items-center justify-center rounded-[5px] w-7 h-7 transition-colors disabled:opacity-30 disabled:pointer-events-none', active ? 'bg-accent/20 text-accent' : 'text-mute hover:text-fg hover:bg-panel3', className)}
      {...rest}
    >
      <Icon name={icon} size={size} />
    </button>
  );
}

export function Slider({ label, value, min, max, step = 1, onChange, onCommit, unit = '', digits, title, disabled, compact }: {
  label?: string; value: number; min: number; max: number; step?: number; unit?: string; digits?: number; title?: string; disabled?: boolean; compact?: boolean;
  onChange: (v: number) => void; onCommit?: (v: number) => void;
}) {
  const d = digits ?? (step >= 1 ? 0 : step >= 0.1 ? 1 : 2);
  const [text, setText] = useState(value.toFixed(d));
  useEffect(() => setText(value.toFixed(d)), [value, d]);
  const commitText = () => {
    const v = parseFloat(text);
    if (Number.isFinite(v)) {
      const c = Math.max(min, Math.min(max, v));
      onChange(c);
      onCommit?.(c);
    } else setText(value.toFixed(d));
  };
  return (
    <label className={cx('flex items-center gap-2 min-h-6', disabled && 'opacity-40 pointer-events-none')} title={title}>
      {label && <span className={cx(compact ? 'shrink-0' : 'w-24 shrink-0', 'text-mute truncate')}>{label}</span>}
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(parseFloat(e.target.value))} onPointerUp={(e) => onCommit?.(parseFloat((e.target as HTMLInputElement).value))} onKeyUp={(e) => onCommit?.(parseFloat((e.target as HTMLInputElement).value))} />
      <input
        type="text"
        className="w-12 text-right shrink-0 !px-1 !py-0.5"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commitText}
        onKeyDown={(e) => e.key === 'Enter' && commitText()}
        aria-label={label}
      />
      {unit && <span className="text-dim w-3 -ml-1">{unit}</span>}
    </label>
  );
}

export function NumberField({ label, value, onChange, step = 1, min, max, className, width = 'w-16' }: { label?: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; className?: string; width?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(Math.round(value * 1000) / 1000)), [value]);
  const commit = () => {
    const v = parseFloat(text);
    if (Number.isFinite(v)) onChange(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, v)));
    else setText(String(value));
  };
  return (
    <label className={cx('flex items-center gap-1', className)}>
      {label && <span className="text-mute">{label}</span>}
      <input type="text" className={width} value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const v = value + (e.key === 'ArrowUp' ? step : -step) * (e.shiftKey ? 10 : 1);
            onChange(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, v)));
          }
        }} />
    </label>
  );
}

export function Select<T extends string>({ value, options, onChange, className, label, title }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; className?: string; label?: string; title?: string }) {
  return (
    <label className={cx('flex items-center gap-2', className)} title={title}>
      {label && <span className="w-24 shrink-0 text-mute">{label}</span>}
      <select className="flex-1 min-w-0" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function Toggle({ label, checked, onChange, title, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; title?: string; disabled?: boolean }) {
  return (
    <label className={cx('flex items-center gap-2 cursor-pointer min-h-6', disabled && 'opacity-40 pointer-events-none')} title={title}>
      <span className={cx('relative w-7 h-4 rounded-full transition-colors', checked ? 'bg-accent' : 'bg-line2')}>
        <span className={cx('absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all', checked ? 'left-3.5' : 'left-0.5')} />
      </span>
      <input type="checkbox" className="sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export function ColorInput({ value, onChange, label, onCommit, compact }: { value: string; onChange: (v: string) => void; onCommit?: (v: string) => void; label?: string; compact?: boolean }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <label className="flex items-center gap-2 min-h-6">
      {label && <span className="w-24 shrink-0 text-mute">{label}</span>}
      <span className="relative w-6 h-6 rounded border border-line2 overflow-hidden checker shrink-0">
        <span className="absolute inset-0" style={{ background: value }} />
        <input type="color" className="absolute inset-0 opacity-0 cursor-pointer" value={value.slice(0, 7)} onChange={(e) => onChange(e.target.value)} onBlur={(e) => onCommit?.(e.target.value)} aria-label={label ?? 'colour'} />
      </span>
      {!compact && (
        <input type="text" className="w-20 font-mono" value={text} onChange={(e) => setText(e.target.value)}
          onBlur={() => (/^#[0-9a-f]{6}$/i.test(text) ? (onChange(text), onCommit?.(text)) : setText(value))}
          onKeyDown={(e) => e.key === 'Enter' && /^#[0-9a-f]{6}$/i.test(text) && (onChange(text), onCommit?.(text))} />
      )}
    </label>
  );
}

export function Modal({ title, onClose, children, footer, width = 560, icon, testId }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number; icon?: IconName; testId?: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label={title} data-testid={testId} className="anim-in flex flex-col max-h-[88vh] bg-panel border border-line2 rounded-lg shadow-2xl" style={{ width }}>
        <div className="flex items-center gap-2 h-10 px-4 border-b border-line shrink-0">
          {icon && <Icon name={icon} className="text-accent" />}
          <div className="font-semibold text-[13px] flex-1">{title}</div>
          <IconButton icon="close" title="Close" onClick={onClose} />
        </div>
        <div className="flex-1 overflow-auto p-4">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 h-12 px-4 border-t border-line shrink-0">{footer}</div>}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ value, tabs, onChange, className }: { value: T; tabs: { id: T; label: string; icon?: IconName }[]; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={cx('flex items-center gap-0.5 border-b border-line', className)} role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
          className={cx('focus-ring flex items-center gap-1.5 h-8 px-3 -mb-px border-b-2 transition-colors', value === t.id ? 'border-accent text-fg' : 'border-transparent text-mute hover:text-fg')}>
          {t.icon && <Icon name={t.icon} size={14} />}
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Section({ title, children, actions, defaultOpen = true, icon }: { title: string; children: ReactNode; actions?: ReactNode; defaultOpen?: boolean; icon?: IconName }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-line">
      <div className="flex items-center h-7 px-2 gap-1 bg-panel2/60">
        <button type="button" className="flex items-center gap-1 flex-1 text-left text-[11px] uppercase tracking-wide text-mute hover:text-fg" onClick={() => setOpen(!open)}>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
          {icon && <Icon name={icon} size={13} />}
          {title}
        </button>
        {actions}
      </div>
      {open && <div className="p-2 space-y-1.5">{children}</div>}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="flex items-start gap-2 min-h-6">
      <span className="w-24 shrink-0 text-mute pt-1">{label}</span>
      <div className="flex-1 min-w-0">
        {children}
        {hint && <div className="text-dim text-[11px] mt-0.5">{hint}</div>}
      </div>
    </div>
  );
}

/** Drag handle that reports pixel deltas; used for resizable panels. */
export function ResizeHandle({ dir, onDelta, onEnd }: { dir: 'x' | 'y'; onDelta: (d: number) => void; onEnd?: () => void }) {
  const last = useRef(0);
  return (
    <div
      role="separator"
      aria-orientation={dir === 'x' ? 'vertical' : 'horizontal'}
      className={cx('shrink-0 bg-transparent hover:bg-accent/50 active:bg-accent transition-colors z-10', dir === 'x' ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize')}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        last.current = dir === 'x' ? e.clientX : e.clientY;
      }}
      onPointerMove={(e) => {
        if (!(e.buttons & 1)) return;
        const v = dir === 'x' ? e.clientX : e.clientY;
        onDelta(v - last.current);
        last.current = v;
      }}
      onPointerUp={() => onEnd?.()}
    />
  );
}

export interface MenuItem {
  label?: string;
  shortcut?: string;
  onClick?: () => void;
  disabled?: boolean;
  separator?: boolean;
  checked?: boolean;
}

export function DropdownMenu({ label, items, testId }: { label: ReactNode; items: MenuItem[]; testId?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button type="button" data-testid={testId} className={cx('h-7 px-2.5 rounded-[5px] hover:bg-panel3', open && 'bg-panel3')} onClick={() => setOpen(!open)}>{label}</button>
      {open && (
        <div className="anim-in absolute left-0 top-8 z-40 min-w-56 py-1 bg-panel2 border border-line2 rounded-md shadow-xl" role="menu">
          {items.map((it, i) =>
            it.separator ? <div key={i} className="my-1 border-t border-line" /> : (
              <button key={i} type="button" role="menuitem" disabled={it.disabled}
                className="flex items-center w-full h-7 px-3 gap-2 text-left hover:bg-accent hover:text-black disabled:opacity-35 disabled:pointer-events-none"
                onClick={() => { setOpen(false); it.onClick?.(); }}>
                <span className="w-3">{it.checked && <Icon name="check" size={12} />}</span>
                <span className="flex-1">{it.label}</span>
                {it.shortcut && <span className="text-[11px] opacity-60">{it.shortcut}</span>}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  useEffect(() => {
    const close = () => onClose();
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
    };
  }, [onClose]);
  return (
    <div className="fixed z-50 min-w-48 py-1 bg-panel2 border border-line2 rounded-md shadow-xl anim-in" style={{ left: Math.min(x, window.innerWidth - 220), top: Math.min(y, window.innerHeight - items.length * 28 - 10) }} onPointerDown={(e) => e.stopPropagation()} role="menu">
      {items.map((it, i) =>
        it.separator ? <div key={i} className="my-1 border-t border-line" /> : (
          <button key={i} type="button" role="menuitem" disabled={it.disabled} className="flex items-center w-full h-7 px-3 gap-2 text-left hover:bg-accent hover:text-black disabled:opacity-35" onClick={() => { onClose(); it.onClick?.(); }}>
            <span className="flex-1">{it.label}</span>
            {it.shortcut && <span className="text-[11px] opacity-60">{it.shortcut}</span>}
          </button>
        ),
      )}
    </div>
  );
}

export function Progress({ value, label }: { value: number; label?: string }) {
  return (
    <div className="space-y-1">
      {label && <div className="text-mute text-[11px] truncate">{label}</div>}
      <div className="h-1.5 rounded bg-line overflow-hidden">
        {value < 0 ? <div className="h-full w-1/3 bg-accent animate-pulse" /> : <div className="h-full bg-accent transition-all" style={{ width: `${Math.round(value * 100)}%` }} />}
      </div>
    </div>
  );
}

export function Badge({ children, tone = 'mute' }: { children: ReactNode; tone?: 'mute' | 'accent' | 'ok' | 'warn' | 'err' }) {
  const t = { mute: 'bg-line text-mute', accent: 'bg-accent/20 text-accent', ok: 'bg-ok/15 text-ok', warn: 'bg-warn/15 text-warn', err: 'bg-err/15 text-err' }[tone];
  return <span className={cx('inline-flex items-center h-[18px] px-1.5 rounded text-[10px] font-semibold uppercase tracking-wide', t)}>{children}</span>;
}

export function Empty({ icon, title, children }: { icon: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center gap-2 p-6 text-mute">
      <Icon name={icon} size={28} className="text-dim" />
      <div className="text-fg font-medium">{title}</div>
      {children && <div className="text-[11px] max-w-64">{children}</div>}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex items-center h-[18px] px-1.5 rounded border border-line2 bg-panel3 text-[10px] font-mono text-mute">{children}</kbd>;
}

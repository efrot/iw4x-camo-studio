/**
 * The left side of Quick Create and Creative Studio: a rail of categories and the active panel,
 * plus contextual next-step suggestions. Both modes edit the same document as the Advanced Studio.
 */
import type { DocSession } from '../engine/session';
import { findDesign } from '../engine/design';
import { useSessionTick } from '../engine/hooks';
import { useApp } from '../state/app';
import { cx } from '../ui/kit';
import { Icon } from '../ui/icons';
import { CATEGORIES, useCreative, type Category } from './common';
import { DesignPanel } from './DesignPanel';
import { ColorsPanel } from './ColorsPanel';
import { PartsPanel } from './PartsPanel';
import { GraphicsPanel, decalLayers } from './GraphicsPanel';
import { TextPanel, textLayers } from './TextPanel';
import { FinishPanel } from './FinishPanel';
import { BrushPanel } from './BrushPanel';
import { PreviewPanel } from './PreviewPanel';

export function CategoryRail({ mode }: { mode: 'quick' | 'creative' }) {
  const { category, set } = useCreative();
  const cats = CATEGORIES.filter((c) => mode === 'creative' || c.quick);
  return (
    <nav className="flex w-[68px] shrink-0 flex-col gap-0.5 border-r border-line bg-bg py-1.5" aria-label="Create" data-testid="category-rail">
      {cats.map((c) => (
        <button key={c.id} type="button" title={c.hint} onClick={() => set({ category: c.id })} data-testid={`cat-${c.id}`} aria-current={category === c.id ? 'page' : undefined}
          className={cx('mx-1 flex flex-col items-center gap-1 rounded-md px-1 py-2 text-[10.5px] focus-ring', category === c.id ? 'bg-accent/15 text-fg' : 'text-mute hover:bg-panel2 hover:text-fg')}>
          <Icon name={c.icon} size={18} className={category === c.id ? 'text-accent' : ''} />
          {c.label}
        </button>
      ))}
    </nav>
  );
}

export function CategoryPanel({ s, mode }: { s: DocSession; mode: 'quick' | 'creative' }) {
  let category = useCreative((c) => c.category);
  if (mode === 'quick' && category === 'brush') category = 'design';
  switch (category) {
    case 'design': return <DesignPanel s={s} />;
    case 'colors': return <ColorsPanel s={s} />;
    case 'parts': return <PartsPanel s={s} />;
    case 'graphics': return <GraphicsPanel s={s} />;
    case 'text': return <TextPanel s={s} />;
    case 'finish': return <FinishPanel s={s} />;
    case 'brush': return <BrushPanel s={s} />;
    case 'preview': return <PreviewPanel s={s} />;
    default: return null;
  }
}

interface Suggestion {
  id: string;
  label: string;
  run: () => void;
}

/** Up to three next steps, based on what is on the weapon and what the user just did. */
export function suggestions(s: DocSession): Suggestion[] {
  const go = (c: Category) => () => useCreative.getState().set({ category: c });
  const app = useApp.getState();
  const design = findDesign(s);
  const hasText = textLayers(s).length > 0;
  const hasGraphic = decalLayers(s).length > 0;
  const last = useCreative.getState().lastAction;
  const out: Suggestion[] = [];
  if (!design && s.history.list().labels.length === 0) out.push({ id: 'design', label: 'Pick a design', run: go('design') });
  if (last === 'design') out.push({ id: 'colors', label: 'Change its colours', run: go('colors') });
  if (last === 'logo') out.push({ id: 'logo-color', label: 'Match the logo to the design colours', run: go('graphics') });
  if (!hasText) out.push({ id: 'text', label: 'Add your gamertag', run: go('text') });
  if (!hasGraphic && out.length < 3) out.push({ id: 'graphics', label: 'Add a logo or sticker', run: go('graphics') });
  if (design && !design.spec.finishes.length && out.length < 3) out.push({ id: 'finish', label: 'Make it look worn or metallic', run: go('finish') });
  if (s.doc.kind === 'skin' && out.length < 3) out.push({ id: 'parts', label: 'Colour single parts', run: go('parts') });
  if (design || hasText || hasGraphic) out.push({ id: 'install', label: 'Put it in the game', run: () => app.openDialog('export-hub') });
  return out.slice(0, 3);
}

export function NextSteps({ s }: { s: DocSession }) {
  useSessionTick(s, ['structure', 'history']);
  useCreative((c) => c.lastAction);
  const list = suggestions(s);
  if (!list.length) return null;
  return (
    <div className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-line bg-panel/90 px-2 py-1 shadow-lg backdrop-blur" data-testid="next-steps">
      <Icon name="bulb" size={13} className="text-accent" />
      <span className="text-[11px] text-mute">Next:</span>
      {list.map((x) => (
        <button key={x.id} onClick={x.run} className="rounded-full px-2 py-0.5 text-[11px] text-fg hover:bg-accent/20" data-testid={`next-${x.id}`}>{x.label}</button>
      ))}
    </div>
  );
}

export function BusyBadge() {
  const busy = useCreative((c) => c.busy);
  if (!busy) return null;
  return (
    <div className="pointer-events-none flex items-center gap-2 rounded-full bg-black/60 px-3 py-1 text-[11px] text-accent" data-testid="busy">
      <span className="h-2 w-2 animate-pulse rounded-full bg-accent" />{busy}…
    </div>
  );
}

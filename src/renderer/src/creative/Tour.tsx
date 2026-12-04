/**
 * "Show me around": a short interactive tour of Quick Create. Each step rings one control and
 * explains it; steps that ask for a click move on when the user clicks the ringed control. The
 * tour never blocks the editor: everything outside the small card stays usable.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { useApp } from '../state/app';
import { Button } from '../ui/kit';
import { Icon } from '../ui/icons';

export interface TourStep {
  target: string;
  title: string;
  text: string;
  /** move on when the ringed control is clicked */
  advanceOnClick?: boolean;
}

export const QUICK_TOUR: TourStep[] = [
  { target: 'category-rail', title: 'Everything you can change', text: 'Design, colours, parts, graphics, text, finish and preview: one click each, in this column.' },
  { target: 'cat-design', title: 'Pick a design', text: 'Click Design to browse more than 200 ready-made designs, or let the designer suggest some.', advanceOnClick: true },
  { target: 'cat-colors', title: 'Make it yours', text: 'Click Colours and try a palette. Every change can be undone with Ctrl+Z.', advanceOnClick: true },
  { target: 'cat-text', title: 'Add your gamertag', text: 'Click Text, type your name and pick a style. Logos and stickers are under Graphics.', advanceOnClick: true },
  { target: 'viewport-3d', title: 'Look around', text: 'Drag to turn the weapon, scroll to zoom, right-drag to move. Preview has camera angles and before/after.' },
  { target: 'open-export-hub', title: 'Put it in the game', text: 'Checks your design, tells you what (if anything) needs fixing, and installs it, or makes a file to share.' },
  { target: 'ws-creative', title: 'More tools when you want them', text: 'Creative Studio and Advanced Studio show the same work with layers, painting and every tool. Switching never loses anything.' },
];

interface TourState {
  steps: TourStep[] | null;
  i: number;
  start: (steps: TourStep[]) => void;
  stop: () => void;
  next: () => void;
  back: () => void;
}

export const useTour = create<TourState>((set, get) => ({
  steps: null,
  i: 0,
  start: (steps) => set({ steps, i: 0 }),
  stop: () => {
    set({ steps: null, i: 0 });
    const app = useApp.getState();
    if (!app.settings.tutorialsDone.includes('quick-tour')) void app.updateSettings({ tutorialsDone: [...app.settings.tutorialsDone, 'quick-tour'] });
  },
  next: () => {
    const { steps, i } = get();
    if (!steps) return;
    if (i + 1 >= steps.length) get().stop();
    else set({ i: i + 1 });
  },
  back: () => set({ i: Math.max(0, get().i - 1) }),
}));

const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

/** The offer at the top of Quick Create until the tour was taken or dismissed. */
export function TourOffer() {
  const app = useApp();
  const running = useTour((t) => !!t.steps);
  const st = app.settings;
  if (running || st.tutorialsDone.includes('quick-tour') || st.tipsDismissed.includes('quick-tour')) return null;
  return (
    <div className="flex items-center gap-2 border-b border-line bg-accent/10 px-3 py-1.5 text-[11px]" data-testid="tour-offer">
      <Icon name="sparkle" size={12} className="text-accent" />
      <span className="flex-1">New here? A one-minute tour shows the basics.</span>
      <button className="font-semibold text-accent underline" onClick={() => useTour.getState().start(QUICK_TOUR)} data-testid="tour-start">Show me around</button>
      <button className="text-dim hover:text-fg" title="Don't show again" aria-label="Dismiss" onClick={() => void app.updateSettings({ tipsDismissed: [...st.tipsDismissed, 'quick-tour'] })}><Icon name="close" size={11} /></button>
    </div>
  );
}

export function TourOverlay() {
  const { steps, i, next, back, stop } = useTour();
  const step = steps?.[i] ?? null;
  const [rect, setRect] = useState<DOMRect | null>(null);

  // follow the ringed control as panels open and the window resizes
  useEffect(() => {
    if (!step) return;
    let raf = 0, last = '';
    const tick = () => {
      const el = find(step.target);
      const r = el?.getBoundingClientRect() ?? null;
      const key = r ? `${r.x}|${r.y}|${r.width}|${r.height}` : '';
      if (key !== last) { last = key; setRect(r && r.width > 0 ? r : null); }
      raf = window.setTimeout(tick, 250) as unknown as number;
    };
    tick();
    return () => window.clearTimeout(raf);
  }, [step]);

  // interactive steps: clicking the ringed control moves on
  useEffect(() => {
    if (!step?.advanceOnClick) return;
    const onClick = (e: MouseEvent) => {
      const el = find(step.target);
      if (el && e.target instanceof Node && el.contains(e.target)) window.setTimeout(next, 150);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [step, next]);

  useEffect(() => {
    if (!step) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') stop(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, stop]);

  if (!steps || !step) return null;
  const W = window.innerWidth, H = window.innerHeight;
  const cardW = 300;
  // place the card beside the control: right of it if there is room, else below, else above
  let left = rect ? rect.right + 12 : W / 2 - cardW / 2;
  let top = rect ? rect.top : H / 2 - 80;
  if (rect && left + cardW > W - 8) { left = Math.max(8, Math.min(W - cardW - 8, rect.left + rect.width / 2 - cardW / 2)); top = rect.bottom + 12; }
  if (top + 170 > H) top = Math.max(8, (rect?.top ?? H) - 182);
  if (rect && rect.height > H * 0.6) { top = rect.top + 40; left = rect.width > W * 0.4 ? rect.left + 40 : left; }

  return (
    <div className="pointer-events-none fixed inset-0 z-[60]" data-testid="tour">
      {rect && <div className="absolute rounded-lg ring-2 ring-accent ring-offset-2 ring-offset-bg transition-all" style={{ left: rect.left - 3, top: rect.top - 3, width: rect.width + 6, height: rect.height + 6, boxShadow: '0 0 0 4px rgba(255,122,26,0.25)' }} />}
      <div className="pointer-events-auto absolute rounded-lg border border-accent/60 bg-panel p-3 shadow-2xl" style={{ left, top, width: cardW }} role="dialog" aria-label={step.title} data-testid="tour-card">
        <div className="mb-1 flex items-center gap-2">
          <Icon name="sparkle" size={14} className="text-accent" />
          <span className="flex-1 text-[13px] font-semibold">{step.title}</span>
          <span className="text-[10px] text-dim">{i + 1} / {steps.length}</span>
        </div>
        <div className="text-[12px] text-mute">{step.text}</div>
        {!rect && <div className="mt-1 text-[11px] text-dim">(This control is not on screen right now.)</div>}
        <div className="mt-2 flex items-center gap-1.5">
          <Button small variant="ghost" onClick={stop} data-testid="tour-skip">{i + 1 < steps.length ? 'Skip tour' : 'Close'}</Button>
          <span className="flex-1" />
          {i > 0 && <Button small onClick={back}>Back</Button>}
          <Button small variant="primary" onClick={next} data-testid="tour-next">{i + 1 < steps.length ? (step.advanceOnClick ? 'Next (or click it)' : 'Next') : 'Done'}</Button>
        </div>
      </div>
    </div>
  );
}

/**
 * The three modes: Quick Create (guided), Creative Studio (more freedom) and Advanced Studio (every
 * tool). All edit the same document. Pure, so it is unit-tested.
 */
export type Workspace = 'quick' | 'creative' | 'advanced';
export const WORKSPACES: { id: Workspace; label: string; title: string }[] = [
  { id: 'quick', label: 'Quick Create', title: 'Pick a design, colours, a logo and your name, then put it in the game' },
  { id: 'creative', label: 'Creative Studio', title: 'Designs plus painting, layers, the flat texture and more control' },
  { id: 'advanced', label: 'Advanced Studio', title: 'Every tool: layers, masks, selections, filters, channels' },
];
/**
 * Quick Create centres on the 3D weapon. The Advanced Studio opens with the 3D weapon and the flat
 * texture side by side when coming from Quick Create; otherwise each mode keeps the chosen layout.
 */
export function viewFor(next: Workspace, prev: Workspace, view: ViewLayout): ViewLayout {
  if (next === 'quick') return '3d';
  if (next === 'advanced' && prev === 'quick' && view === '3d') return 'split';
  return view;
}

/** Workspaces of version 0.1 map to the new modes. */
export function migrateWorkspace(w: string | undefined | null): Workspace {
  if (w === 'quick' || w === 'creative' || w === 'advanced') return w;
  if (w === 'beginner') return 'quick';
  if (w === 'paint3d' || w === 'texture') return 'advanced';
  return 'quick';
}
export type ViewLayout = '3d' | '2d' | 'split';

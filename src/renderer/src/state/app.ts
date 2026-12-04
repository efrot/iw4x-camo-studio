/** Global UI state: settings, weapon index, screens, dialogs, toasts, layout. */
import { create } from 'zustand';
import type { AppSettings, WeaponEntry, WeaponIndex, ProgressEvent } from '@shared/types';
import { DEFAULT_SETTINGS } from '@shared/types';
import { api, errorMessage } from '../lib/api';
import type { DocSession } from '../engine/session';
import type { PixelBuffer } from '@shared/document/composite';

export type Screen = 'loading' | 'setup' | 'home' | 'editor';
export { WORKSPACES, migrateWorkspace, viewFor, type ViewLayout, type Workspace } from './workspace';
import { migrateWorkspace, viewFor, type ViewLayout, type Workspace } from './workspace';
export type DialogId =
  | null | 'export' | 'install' | 'manager' | 'settings' | 'showcase' | 'adapt' | 'newdoc' | 'recovery' | 'versions'
  | 'pack' | 'batch' | 'about' | 'shortcuts' | 'import-report' | 'wizard' | 'pack-open' | 'templates'
  | 'designer' | 'mixer' | 'export-hub' | 'quick-start' | 'brand-kits' | 'wardrobe' | 'updates' | 'psd-assistant';

export interface Toast {
  id: number;
  kind: 'info' | 'ok' | 'warn' | 'err';
  text: string;
  detail?: string;
}

export interface TextPrompt {
  title: string;
  label: string;
  value: string;
  confirm?: string;
  resolve(v: string | null): void;
}

export interface ConfirmPrompt {
  title: string;
  message: string;
  confirm: string;
  danger?: boolean;
  resolve(ok: boolean): void;
}

export interface Layout {
  left: number;
  right: number;
  split: number;
  leftOpen: boolean;
  rightOpen: boolean;
}

const LAYOUT_KEY = 'iw4cs.layout';
function loadLayout(): Layout {
  try {
    const l = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '');
    if (l && typeof l.left === 'number') return { leftOpen: true, rightOpen: true, ...l };
  } catch {
    /* default */
  }
  return { left: 270, right: 320, split: 0.5, leftOpen: true, rightOpen: true };
}

interface AppState {
  screen: Screen;
  settings: AppSettings;
  index: WeaponIndex | null;
  workspace: Workspace;
  view: ViewLayout;
  layout: Layout;
  dialog: DialogId;
  dialogArg: unknown;
  toasts: Toast[];
  progress: ProgressEvent | null;
  paletteOpen: boolean;
  appVersion: string;
  /** in-app text prompt (replaces window.prompt) */
  textPrompt: TextPrompt | null;
  askText(title: string, label: string, value?: string, confirm?: string): Promise<string | null>;
  /** in-app yes/no question (replaces window.confirm, whose native box does not match the app) */
  confirmPrompt: ConfirmPrompt | null;
  askConfirm(title: string, message: string, confirm?: string, danger?: boolean): Promise<boolean>;
  setScreen(s: Screen): void;
  loadSettings(): Promise<void>;
  updateSettings(p: Partial<AppSettings>): Promise<void>;
  setIndex(i: WeaponIndex | null): void;
  setWorkspace(w: Workspace): void;
  setView(v: ViewLayout): void;
  setLayout(p: Partial<Layout>): void;
  openDialog(d: DialogId, arg?: unknown): void;
  closeDialog(): void;
  toast(kind: Toast['kind'], text: string, detail?: string): void;
  dismissToast(id: number): void;
  setProgress(p: ProgressEvent | null): void;
  setPaletteOpen(v: boolean): void;
  weapon(id: string | null | undefined): WeaponEntry | null;
  toggleFavorite(id: string): void;
  pushRecentWeapon(id: string): void;
}

let toastId = 0;

export const useApp = create<AppState>((set, get) => ({
  screen: 'loading',
  settings: DEFAULT_SETTINGS,
  index: null,
  workspace: 'quick',
  view: '3d',
  layout: loadLayout(),
  dialog: null,
  dialogArg: null,
  toasts: [],
  progress: null,
  paletteOpen: false,
  appVersion: '',
  textPrompt: null,
  askText: (title, label, value = '', confirm) =>
    new Promise((resolve) => {
      get().textPrompt?.resolve(null);
      set({ textPrompt: { title, label, value, confirm, resolve: (v) => { set({ textPrompt: null }); resolve(v); } } });
    }),
  confirmPrompt: null,
  askConfirm: (title, message, confirm = 'OK', danger = false) =>
    new Promise((resolve) => {
      get().confirmPrompt?.resolve(false);
      set({ confirmPrompt: { title, message, confirm, danger, resolve: (ok) => { set({ confirmPrompt: null }); resolve(ok); } } });
    }),
  setScreen: (screen) => set({ screen }),
  loadSettings: async () => {
    const settings = await api.settings.get();
    const info = await api.app.info();
    const workspace = migrateWorkspace(settings.workspace);
    set({ settings, workspace, view: viewFor(workspace, get().workspace, get().view), appVersion: info.version });
    if (workspace !== settings.workspace) void api.settings.set({ workspace }).catch(() => undefined);
  },
  updateSettings: async (p) => {
    try {
      const settings = await api.settings.set(p);
      set({ settings });
    } catch (err) {
      get().toast('err', 'Could not save settings', errorMessage(err));
    }
  },
  setIndex: (index) => set({ index }),
  setWorkspace: (workspace) => {
    set({ workspace, view: viewFor(workspace, get().workspace, get().view) });
    void get().updateSettings({ workspace });
  },
  setView: (view) => set({ view }),
  setLayout: (p) => {
    const layout = { ...get().layout, ...p };
    layout.left = Math.max(200, Math.min(520, layout.left));
    layout.right = Math.max(260, Math.min(560, layout.right));
    layout.split = Math.max(0.15, Math.min(0.85, layout.split));
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
    set({ layout });
  },
  openDialog: (dialog, dialogArg = null) => set({ dialog, dialogArg }),
  closeDialog: () => set({ dialog: null, dialogArg: null }),
  toast: (kind, text, detail) => {
    const id = ++toastId;
    set({ toasts: [...get().toasts, { id, kind, text, detail }].slice(-5) });
    setTimeout(() => get().dismissToast(id), kind === 'err' ? 9000 : 4500);
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  setProgress: (progress) => set({ progress }),
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  weapon: (id) => (id ? get().index?.weapons.find((w) => w.id === id) ?? null : null),
  toggleFavorite: (id) => {
    const f = get().settings.favorites;
    void get().updateSettings({ favorites: f.includes(id) ? f.filter((x) => x !== id) : [...f, id] });
  },
  pushRecentWeapon: (id) => {
    const r = [id, ...get().settings.recentWeapons.filter((x) => x !== id)].slice(0, 12);
    void get().updateSettings({ recentWeapons: r });
  },
}));

// ---------------------------------------------------------------- documents

interface DocsState {
  sessions: DocSession[];
  activeId: string | null;
  tick: number;
  add(s: DocSession): void;
  close(id: string): void;
  setActive(id: string): void;
  active(): DocSession | null;
  bump(): void;
}

export const useDocs = create<DocsState>((set, get) => ({
  sessions: [],
  activeId: null,
  tick: 0,
  add: (s) => {
    set({ sessions: [...get().sessions, s], activeId: s.id });
    useApp.getState().setScreen('editor');
  },
  close: (id) => {
    const sessions = get().sessions.filter((s) => s.id !== id);
    get().sessions.find((s) => s.id === id)?.dispose();
    const activeId = get().activeId === id ? sessions[sessions.length - 1]?.id ?? null : get().activeId;
    set({ sessions, activeId });
    if (!sessions.length) useApp.getState().setScreen('home');
  },
  setActive: (activeId) => set({ activeId }),
  active: () => get().sessions.find((s) => s.id === get().activeId) ?? null,
  bump: () => set({ tick: get().tick + 1 }),
}));

// ---------------------------------------------------------------- tools

export type ToolId = 'move' | 'brush' | 'eraser' | 'fill' | 'gradient' | 'picker' | 'select-rect' | 'select-ellipse' | 'lasso' | 'wand' | 'clone' | 'text' | 'shape' | 'decal' | 'component';

export interface ToolState {
  tool: ToolId;
  primary: string;
  secondary: string;
  size: number;
  hardness: number;
  opacity: number;
  flow: number;
  spacing: number;
  tolerance: number;
  contiguous: boolean;
  sampleAll: boolean;
  gradientRadial: boolean;
  selectMode: 'replace' | 'add' | 'subtract';
  shapeKind: 'rect' | 'ellipse' | 'line' | 'polygon' | 'star';
  shapeFill: boolean;
  shapeStrokeWidth: number;
  font: string;
  fontSize: number;
  fontWeight: number;
  symmetryX: boolean;
  /** 3D painting: restrict to the selected component */
  restrictToComponent: boolean;
  pressure: boolean;
  /** decal tool: image, name, width on screen (3D) or in texels (2D), rotation, mirror */
  decalImage: PixelBuffer | null;
  decalName: string;
  decalSize: number;
  decalRotation: number;
  decalMirror: boolean;
  /** clone tool source offset (set with Alt+click) */
  cloneSource: [number, number] | null;
  /** paint into the active layer's mask instead of its pixels */
  maskEdit: boolean;
  set(p: Partial<ToolState>): void;
  swap(): void;
}

export const useTools = create<ToolState>((set, get) => ({
  tool: 'brush',
  primary: '#ff7a1a',
  secondary: '#1a1c20',
  size: 24,
  hardness: 0.6,
  opacity: 1,
  flow: 1,
  spacing: 0.2,
  tolerance: 32,
  contiguous: true,
  sampleAll: true,
  gradientRadial: false,
  selectMode: 'replace',
  shapeKind: 'rect',
  shapeFill: true,
  shapeStrokeWidth: 4,
  font: 'Segoe UI',
  fontSize: 64,
  fontWeight: 800,
  symmetryX: false,
  restrictToComponent: false,
  pressure: true,
  decalImage: null,
  decalName: '',
  decalSize: 220,
  decalRotation: 0,
  decalMirror: false,
  cloneSource: null,
  maskEdit: false,
  set: (p) => set(p),
  swap: () => set({ primary: get().secondary, secondary: get().primary }),
}));

// ---------------------------------------------------------------- 3D view state

export type RenderMode = 'authentic' | 'studio' | 'albedo' | 'mask' | 'uv' | 'normals' | 'wire';

export interface ViewState {
  renderMode: RenderMode;
  compare: boolean;
  compareSplit: number;
  firstPerson: boolean;
  attachments: string[];
  /** camo slot shown on the model in the preview (for camo docs or skins) */
  previewSlot: string | null;
  hoverComponent: string | null;
  selectedComponent: string | null;
  /** uv island highlight from 3D hover/selection */
  highlightIslands: number[];
  showUv: boolean;
  autoRotate: boolean;
  exposure: number;
  /** model primitives hidden in the 3D view */
  hiddenPrims: number[];
  /** 2D view: show 3x3 tiling for camo tiles */
  tilePreview: boolean;
  /** 2D view: tint the camo-mask region */
  maskOverlay: boolean;
  set(p: Partial<ViewState>): void;
}

export const useView = create<ViewState>((set) => ({
  renderMode: 'authentic',
  compare: false,
  compareSplit: 0.5,
  firstPerson: false,
  attachments: [],
  previewSlot: null,
  hoverComponent: null,
  selectedComponent: null,
  highlightIslands: [],
  showUv: true,
  autoRotate: false,
  exposure: 1,
  hiddenPrims: [],
  tilePreview: false,
  maskOverlay: false,
  set: (p) => set(p),
}));

// ---------------------------------------------------------------- panel tabs

export type LeftTab = 'design' | 'weapon' | 'generator' | 'decals' | 'library';
export type RightTab = 'layers' | 'properties' | 'history';

interface UiState {
  leftTab: LeftTab;
  rightTab: RightTab;
  set(p: Partial<Omit<UiState, 'set'>>): void;
}

export const useUi = create<UiState>((set) => ({
  leftTab: 'weapon',
  rightTab: 'layers',
  set: (p) => set(p),
}));

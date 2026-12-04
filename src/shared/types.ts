/** Types shared between main process, preload and renderer. */

export type ClientKind = 'iw4x-x86' | 'iw4x-x64-mm' | 'retail';

export interface InstallValidation {
  dir: string;
  ok: boolean;
  /** human readable problems that block use */
  errors: string[];
  /** non-blocking remarks */
  warnings: string[];
  clients: ClientKind[];
  hasIw4x: boolean;
  iwdCount: number;
  zonesFound: string[];
  unlinkerPath: string | null;
  mods: string[];
  userrawImages: number;
}

export interface DetectedInstall {
  dir: string;
  source: string;
  validation: InstallValidation;
}

export type WeaponCategory =
  | 'assault' | 'smg' | 'lmg' | 'sniper' | 'shotgun' | 'pistol' | 'machine_pistol'
  | 'launcher' | 'riot' | 'other';

export const CATEGORY_LABELS: Record<WeaponCategory, string> = {
  assault: 'Assault Rifles',
  smg: 'Submachine Guns',
  lmg: 'Light Machine Guns',
  sniper: 'Sniper Rifles',
  shotgun: 'Shotguns',
  pistol: 'Handguns',
  machine_pistol: 'Machine Pistols',
  launcher: 'Launchers',
  riot: 'Riot Shield',
  other: 'Other',
};

export interface TextureRef {
  /** material texture semantic: colorMap, normalMap, specularMap, detailMap, ... */
  semantic: string;
  image: string;
}

export interface MaterialInfo {
  name: string;
  techniqueSet: string;
  textures: TextureRef[];
  constants: Record<string, number[]>;
  /** true when the techset has a detail map (d0) and so can carry a camo */
  camoCapable: boolean;
}

export interface CamoSlot {
  /** camo index as used by the game (gunModel index - 1) */
  index: number;
  /** id from mp/camotable.csv, e.g. red_tiger */
  id: string;
  name: string;
  /** detail map image this slot uses on this weapon, e.g. weapon_camo_red_tiger */
  detailImage: string;
  /** detailScale constant of the camo material (UV tiling of the camo) */
  detailScale: [number, number];
  /** every material the camo model swaps: base material → camo material with its own detailScale */
  materials: { base: string; camo: string; detailScale: [number, number] }[];
  viewModel: string;
  worldModel: string | null;
}

export type WeaponSource = 'mw2' | 'iw4x' | 'mod' | 'custom';

export interface WeaponEntry {
  /** base id, e.g. cheytac */
  id: string;
  /** the weapon asset used for models, e.g. cheytac_mp */
  weaponFile: string;
  displayName: string;
  localizeKey: string;
  category: WeaponCategory;
  source: WeaponSource;
  zone: string;
  /** UI image name for the thumbnail (from statstable), if known */
  thumbnailImage: string | null;
  viewModel: string;
  worldModel: string | null;
  attachments: string[];
  variants: string[];
  /** bones the base weapon hides (its attachments' geometry) */
  hideTags: string[];
  /** hideTags of each attachment variant (weapon file name → tags), from the variant weapon files */
  variantHideTags: Record<string, string[]>;
  camoSlots: CamoSlot[];
  /** materials on the base view model */
  materials: MaterialInfo[];
  /** primary (camo-bearing or largest) colour map */
  primaryColorMap: string | null;
}

export interface CamoTableEntry {
  index: number;
  id: string;
  name: string;
}

export interface WeaponIndex {
  version: number;
  gameDir: string;
  createdAt: string;
  zones: { name: string; path: string; size: number; mtimeMs: number }[];
  weapons: WeaponEntry[];
  camoTable: CamoTableEntry[];
  /** image name -> weapons (ids) whose models use it; used for "affected weapons" warnings */
  imageUsers: Record<string, string[]>;
  /** model name -> zone cache folder */
  modelZones: Record<string, string>;
  /** material name -> zone cache folder */
  materialZones: Record<string, string>;
  warnings: string[];
}

export interface ProgressEvent {
  task: string;
  stage: string;
  /** 0..1, or -1 for indeterminate */
  progress: number;
  detail?: string;
}

export interface ImageLookup {
  name: string;
  bytes: Uint8Array;
  kind: 'iwi' | 'dds';
  /** where it was found: "main/iw_07.iwd", "userraw/images", "oat-dump:common_mp" */
  source: string;
}

export type InstallTarget =
  | { kind: 'userraw' }
  | { kind: 'mod'; mod: string };

export interface InstallFile {
  /** game path relative to the IWD root / userraw, e.g. images/weapon_camo_red_tiger.iwi */
  path: string;
  bytes: Uint8Array;
}

export interface InstallRequest {
  label: string;
  projectName?: string;
  projectPath?: string;
  target: InstallTarget;
  files: InstallFile[];
}

export interface InstalledFileRecord {
  path: string;
  absPath: string;
  sha256: string;
  size: number;
  backupPath: string | null;
  /** sha of the file that was replaced, if any */
  replacedSha256: string | null;
}

export interface InstallRecord {
  id: string;
  label: string;
  projectName?: string;
  projectPath?: string;
  target: InstallTarget;
  installedAt: string;
  files: InstalledFileRecord[];
  status: 'active' | 'uninstalled';
}

export interface InstalledFileStatus {
  path: string;
  state: 'ok' | 'missing' | 'modified';
}

export interface InstallStatus {
  record: InstallRecord;
  files: InstalledFileStatus[];
}

export interface ConflictInfo {
  path: string;
  /** where another copy of this game file lives */
  locations: string[];
  note: string;
}

export interface InstallResult {
  record: InstallRecord;
  verified: boolean;
  messages: string[];
}

export interface AppSettings {
  gameDir: string | null;
  unlinkerPath: string | null;
  setupComplete: boolean;
  favorites: string[];
  recentWeapons: string[];
  recentProjects: string[];
  workspace: string;
  shortcuts: Record<string, string>;
  autosaveSeconds: number;
  defaultInstallTarget: InstallTarget;
  palettes: { name: string; colors: string[] }[];
  generatorPresets: { name: string; style: string; params: Record<string, unknown> }[];
  brandingKits: BrandKit[];
  showWizardOnStart: boolean;
  /** check GitHub for new versions in the background (downloads only after the user agrees) */
  autoUpdate: boolean;
  /** interface zoom factor (0.8–1.5) */
  uiScale: number;
  /** design library: favourite and recently used design ids, the user's own designs */
  favoriteDesigns: string[];
  recentDesigns: string[];
  customDesigns: unknown[];
  /** project browser: favourite project paths */
  favoriteProjects: string[];
  /** tutorials finished, tips dismissed */
  tutorialsDone: string[];
  tipsDismissed: string[];
  /** wardrobe: named sets of installed designs */
  wardrobeProfiles: WardrobeProfile[];
  /** remembered for the Text panel and brand kit member variants */
  gamertag: string;
}

export interface BrandKit {
  name: string;
  colors: string[];
  logoDataUrl?: string;
  font?: string;
  tagline?: string;
  /** member names / gamertags for personalised variants */
  members?: string[];
}

export interface WardrobeProfile {
  name: string;
  /** design packs (.iw4camopack bytes are kept in the app library under this name) */
  pack: string;
  createdAt: string;
}

export interface UpdateState {
  status: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'downloaded' | 'error';
  currentVersion: string;
  /** installed: NSIS setup, updates itself; portable/dev: can only point at the download page */
  mode: 'installed' | 'portable' | 'dev';
  latestVersion?: string;
  releaseNotes?: string;
  releaseDate?: string;
  progress?: number;
  bytesPerSecond?: number;
  checkedAt?: string;
  error?: string;
  releasesUrl: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  gameDir: null,
  unlinkerPath: null,
  setupComplete: false,
  favorites: [],
  recentWeapons: [],
  recentProjects: [],
  workspace: 'quick',
  shortcuts: {},
  autosaveSeconds: 60,
  defaultInstallTarget: { kind: 'userraw' },
  palettes: [],
  generatorPresets: [],
  brandingKits: [],
  showWizardOnStart: true,
  autoUpdate: true,
  uiScale: 1,
  favoriteDesigns: [],
  recentDesigns: [],
  customDesigns: [],
  favoriteProjects: [],
  tutorialsDone: [],
  tipsDismissed: [],
  wardrobeProfiles: [],
  gamertag: '',
};

export interface OpenedFile {
  name: string;
  path: string;
  bytes: Uint8Array;
}

export interface AutosaveEntry {
  id: string;
  name: string;
  savedAt: string;
  path: string;
  size: number;
}

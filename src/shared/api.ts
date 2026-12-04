/** The typed bridge exposed by the preload script as `window.studio`. */
import type {
  AppSettings, AutosaveEntry, ConflictInfo, DetectedInstall, ImageLookup, InstallRequest, InstallResult, InstallStatus,
  InstallTarget, InstallValidation, MaterialInfo, OpenedFile, ProgressEvent, UpdateState, WeaponIndex,
} from './types';

export type LibraryKind = 'decals' | 'templates' | 'fonts' | 'profiles';

export interface ProjectPreview {
  thumbnail: Uint8Array | null;
  name: string | null;
  kind: 'camo' | 'skin' | null;
  modifiedAt: string;
  size: number;
}

export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface StudioApi {
  app: {
    info(): Promise<{ version: string; userData: string; platform: string; electron: string; chrome: string }>;
    openDocs(page: string): Promise<void>;
  };
  update: {
    get(): Promise<UpdateState>;
    check(): Promise<UpdateState>;
    download(): Promise<void>;
    install(): Promise<void>;
    openReleases(): Promise<void>;
    onState(cb: (s: UpdateState) => void): () => void;
  };
  settings: {
    get(): Promise<AppSettings>;
    set(patch: Partial<AppSettings>): Promise<AppSettings>;
  };
  game: {
    detect(): Promise<DetectedInstall[]>;
    validate(dir: string): Promise<InstallValidation>;
    chooseDir(): Promise<string | null>;
    chooseUnlinker(): Promise<string | null>;
    buildIndex(opts: { includeMods: boolean }): Promise<WeaponIndex>;
    cancel(): Promise<void>;
    getIndex(): Promise<WeaponIndex | null>;
    indexStale(): Promise<boolean>;
    onProgress(cb: (e: ProgressEvent) => void): () => void;
    model(name: string, mod?: string): Promise<Uint8Array>;
    material(name: string, mod?: string): Promise<MaterialInfo | null>;
    image(name: string, opts?: { includeOverrides?: boolean; mod?: string }): Promise<ImageLookup | null>;
    imageLocations(name: string): Promise<string[]>;
    openFolder(which: 'game' | 'userraw' | 'cache'): Promise<void>;
  };
  files: {
    open(opts: { title?: string; filters?: FileFilter[]; multi?: boolean }): Promise<OpenedFile[]>;
    openFolder(opts: { title?: string; extensions: string[] }): Promise<{ dir: string; files: OpenedFile[] } | null>;
    save(opts: { title?: string; defaultName: string; filters?: FileFilter[]; bytes: Uint8Array }): Promise<string | null>;
    saveToFolder(opts: { title?: string; files: { name: string; bytes: Uint8Array }[] }): Promise<string | null>;
    writeGranted(path: string, bytes: Uint8Array): Promise<void>;
    readGranted(path: string): Promise<OpenedFile>;
    reveal(path: string): Promise<void>;
    projectPreview(path: string): Promise<ProjectPreview | null>;
    pathForDropped(file: File): string;
  };
  autosave: {
    write(id: string, name: string, bytes: Uint8Array): Promise<void>;
    list(): Promise<AutosaveEntry[]>;
    read(id: string): Promise<Uint8Array>;
    clear(id: string): Promise<void>;
  };
  history: {
    push(path: string, bytes: Uint8Array): Promise<void>;
    list(path: string): Promise<{ id: string; savedAt: string; size: number }[]>;
    read(id: string): Promise<Uint8Array>;
  };
  install: {
    install(req: InstallRequest): Promise<InstallResult>;
    status(): Promise<InstallStatus[]>;
    /** bytes of an active install's (unmodified) files, for wardrobe profiles */
    snapshot(id: string): Promise<{ path: string; bytes: Uint8Array }[]>;
    uninstall(id: string): Promise<string[]>;
    conflicts(paths: string[], target: InstallTarget): Promise<ConflictInfo[]>;
    foreign(): Promise<string[]>;
    mods(): Promise<string[]>;
  };
  library: {
    list(kind: LibraryKind): Promise<{ name: string; path: string; size: number }[]>;
    add(kind: LibraryKind, name: string, bytes: Uint8Array): Promise<string>;
    read(kind: LibraryKind, name: string): Promise<Uint8Array>;
    remove(kind: LibraryKind, name: string): Promise<void>;
  };
}

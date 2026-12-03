/** The typed bridge exposed by the preload script as `window.studio`. */
import type {
  AppSettings, AutosaveEntry, ConflictInfo, DetectedInstall, ImageLookup, InstallRequest, InstallResult, InstallStatus,
  InstallTarget, InstallValidation, MaterialInfo, OpenedFile, ProgressEvent, WeaponIndex,
} from './types';

export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface StudioApi {
  app: {
    info(): Promise<{ version: string; userData: string; platform: string; electron: string; chrome: string }>;
    openDocs(page: string): Promise<void>;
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
    uninstall(id: string): Promise<string[]>;
    conflicts(paths: string[], target: InstallTarget): Promise<ConflictInfo[]>;
    foreign(): Promise<string[]>;
    mods(): Promise<string[]>;
  };
  library: {
    list(kind: 'decals' | 'templates'): Promise<{ name: string; path: string; size: number }[]>;
    add(kind: 'decals' | 'templates', name: string, bytes: Uint8Array): Promise<string>;
    read(kind: 'decals' | 'templates', name: string): Promise<Uint8Array>;
    remove(kind: 'decals' | 'templates', name: string): Promise<void>;
  };
}

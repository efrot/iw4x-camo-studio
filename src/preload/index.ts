import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { StudioApi } from '../shared/api';
import type { ProgressEvent, UpdateState } from '../shared/types';

const call = (ch: string, ...args: unknown[]) => ipcRenderer.invoke(ch, ...args);

const api: StudioApi = {
  app: {
    info: () => call('app:info'),
    openDocs: (page) => call('app:openDocs', page),
  },
  update: {
    get: () => call('update:get'),
    check: () => call('update:check'),
    download: () => call('update:download'),
    install: () => call('update:install'),
    openReleases: () => call('update:openReleases'),
    onState: (cb) => {
      const h = (_e: unknown, s: UpdateState) => cb(s);
      ipcRenderer.on('update:state', h);
      return () => ipcRenderer.removeListener('update:state', h);
    },
  },
  settings: {
    get: () => call('settings:get'),
    set: (patch) => call('settings:set', patch),
  },
  game: {
    detect: () => call('game:detect'),
    validate: (dir) => call('game:validate', dir),
    chooseDir: () => call('game:chooseDir'),
    chooseUnlinker: () => call('game:chooseUnlinker'),
    buildIndex: (opts) => call('game:buildIndex', opts),
    cancel: () => call('game:cancel'),
    getIndex: () => call('game:getIndex'),
    indexStale: () => call('game:indexStale'),
    onProgress: (cb) => {
      const h = (_e: unknown, p: ProgressEvent) => cb(p);
      ipcRenderer.on('game:progress', h);
      return () => ipcRenderer.removeListener('game:progress', h);
    },
    model: (name, mod) => call('game:model', name, mod),
    material: (name, mod) => call('game:material', name, mod),
    image: (name, opts) => call('game:image', name, opts),
    imageLocations: (name) => call('game:imageLocations', name),
    openFolder: (which) => call('game:openFolder', which),
  },
  files: {
    open: (opts) => call('files:open', opts),
    openFolder: (opts) => call('files:openFolder', opts),
    save: (opts) => call('files:save', opts),
    saveToFolder: (opts) => call('files:saveToFolder', opts),
    writeGranted: (path, bytes) => call('files:writeGranted', path, bytes),
    readGranted: (path) => call('files:readGranted', path),
    reveal: (path) => call('files:reveal', path),
    projectPreview: (path) => call('files:projectPreview', path),
    pathForDropped: (file) => {
      const p = webUtils.getPathForFile(file);
      if (p) void call('files:grantDropped', p);
      return p;
    },
  },
  autosave: {
    write: (id, name, bytes) => call('autosave:write', id, name, bytes),
    list: () => call('autosave:list'),
    read: (id) => call('autosave:read', id),
    clear: (id) => call('autosave:clear', id),
  },
  history: {
    push: (path, bytes) => call('history:push', path, bytes),
    list: (path) => call('history:list', path),
    read: (id) => call('history:read', id),
  },
  install: {
    install: (req) => call('install:install', req),
    status: () => call('install:status'),
    snapshot: (id) => call('install:snapshot', id),
    uninstall: (id) => call('install:uninstall', id),
    conflicts: (paths, target) => call('install:conflicts', paths, target),
    foreign: () => call('install:foreign'),
    mods: () => call('install:mods'),
  },
  library: {
    list: (kind) => call('library:list', kind),
    add: (kind, name, bytes) => call('library:add', kind, name, bytes),
    read: (kind, name) => call('library:read', kind, name),
    remove: (kind, name) => call('library:remove', kind, name),
  },
};

contextBridge.exposeInMainWorld('studio', api);

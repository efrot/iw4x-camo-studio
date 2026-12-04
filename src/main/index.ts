import { app, BrowserWindow, dialog, Menu, session, shell } from 'electron';
import { join } from 'node:path';
import { Store } from './store';
import { registerIpc } from './ipc';
import { Updater } from './updater';

let mainWindow: BrowserWindow | null = null;
let uiScale = 1;

// Allow tests to isolate user data (settings, cache, autosaves).
if (process.env.IW4CS_USER_DATA) app.setPath('userData', process.env.IW4CS_USER_DATA);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 960,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    backgroundColor: '#141518',
    title: 'IW4X Camo Studio',
    autoHideMenuBar: true,
    icon: join(__dirname, '../../resources/icon.png'),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged || !!process.env.IW4CS_DEVTOOLS,
    },
  });
  mainWindow.on('ready-to-show', () => mainWindow?.show());
  mainWindow.webContents.on('did-finish-load', () => mainWindow?.webContents.setZoomFactor(uiScale));
  // the renderer blocks unload while documents have unsaved changes; ask instead of silently refusing
  mainWindow.webContents.on('will-prevent-unload', (e) => {
    const choice = dialog.showMessageBoxSync(mainWindow!, {
      type: 'warning',
      buttons: ['Close without saving', 'Keep editing'],
      defaultId: 1,
      cancelId: 1,
      title: 'Unsaved changes',
      message: 'Some documents have unsaved changes.',
      detail: 'The most recent autosave (if one was made) is offered for recovery the next time you start IW4X Camo Studio.',
    });
    if (choice === 0) e.preventDefault();
  });
  // never open other windows or navigate away from the app
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const dev = process.env.ELECTRON_RENDERER_URL;
    if (!(dev && url.startsWith(dev))) e.preventDefault();
  });
  if (process.env.ELECTRON_RENDERER_URL) void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // deny every permission request (camera, geolocation, ...); the app needs none
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  const store = new Store(app.getPath('userData'));
  const updater = new Updater(() => mainWindow);
  registerIpc(store, () => mainWindow, updater);
  void store.loadSettings().then((s) => {
    uiScale = Math.max(0.8, Math.min(1.5, Number(s.uiScale) || 1));
    mainWindow?.webContents.setZoomFactor(uiScale);
    updater.schedule(s.autoUpdate !== false);
  });
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

/**
 * ============================================================================
 *  main.js — ULAZNA TAČKA aplikacije (MAIN proces)
 * ============================================================================
 *
 *  Electron aplikacija ima (najmanje) dva procesa:
 *
 *   ┌──────────────────────── MAIN proces (Node.js) ────────────────────────┐
 *   │  ovaj fajl: pravi prozore, meni, čita/piše fajlove, pokreće javac/java │
 *   └───────────────▲───────────────────────────────────────┬───────────────┘
 *                   │ IPC (ipcRenderer.invoke / send)       │ webContents.send
 *   ┌───────────────┴─────── RENDERER proces (Chromium) ────▼───────────────┐
 *   │  src/renderer/index.html: Monaco editor, Vim, tabovi, paneli...       │
 *   │  NEMA pristup Node-u (sandbox) — sve traži preko window.electronAPI    │
 *   └───────────────────────────────────────────────────────────────────────┘
 *           ▲ preload.js (most između njih, izlaže samo dozvoljene funkcije)
 *
 *  Pokretanje:  npm start           (normalno)
 *               npm run dev         (+ otvoren DevTools)
 *               npm run smoke       (automatska provera okruženja, vidi smoke-test.js)
 */
'use strict';

const { existsSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const { ExamPlatform } = require('./exam-platform');
const { Workspace } = require('./workspace');
const { JavaToolchain } = require('./java-toolchain');
const { ProgramRunner } = require('./program-runner');
const { JavaLanguageServer } = require('./java-language-server');
const { ProjectLanguageServers } = require('./project-language-servers');
const { TerminalSession } = require('./terminal');
const { ReviewSandbox } = require('./review-sandbox');
const { registerIpcHandlers } = require('./ipc-handlers');
const { buildMenuTemplate } = require('./menu');
const { attachSmokeTest } = require('./smoke-test');

const IS_SMOKE = process.argv.includes('--smoke');
const IS_DEV = process.argv.includes('--dev');
const demo = process.argv.includes('--demo-student') ? require('../../demo/student') : null;
const windowsDemo = process.argv.includes('--windows-demo');

const RENDERER_HTML = path.join(__dirname, '..', 'renderer', 'index.html');
const PRELOAD_SCRIPT = path.join(__dirname, '..', 'preload', 'preload.js');
// app.getAppPath() = folder sa package.json (koren projekta)
const EXAMPLES_DIR = path.join(app.getAppPath(), 'examples');

// Nastavi da koristiš postojeći profil sa lokalnim ispitnim radovima.
const legacyProfile = path.join(app.getPath('appData'), 'VimKod');
if (demo) {
  const demoProfile = path.join(app.getPath('appData'), 'RCode-demo');
  mkdirSync(demoProfile, { recursive: true });
  app.setPath('userData', demoProfile);
  process.env.VIMKOD_EMAIL = demo.credentials.email;
} else if (existsSync(legacyProfile)) app.setPath('userData', legacyProfile);

const workspace = new Workspace();
const toolchain = new JavaToolchain();
const programs = new ProgramRunner({ openExternal: (url) => shell.openExternal(url) });
const javaLanguage = new JavaLanguageServer({ toolchain });
const projectLanguages = new ProjectLanguageServers();
const terminal = new TerminalSession();
const reviewSandbox = new ReviewSandbox({ terminal: new TerminalSession(), openPreview: openReviewPreview });
const stopReview = () => reviewSandbox.stop().catch(console.error);
const exam = new ExamPlatform({ workspace, dataPath: () => app.getPath('userData') });

/** @type {BrowserWindow|null} */
let mainWindow = null;
let hasUnsavedChanges = false;
let vimEnabled = true;

// Folder sa primerima je dozvoljen od početka (Explorer ga otvara pri startu).
workspace.allowDirectory(EXAMPLES_DIR);

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 560,
    title: 'RCode',
    backgroundColor: '#1d2021', // ista boja kao UI — nema "belog bljeska" pri pokretanju
    show: false, // prikazujemo tek kad je stranica spremna (ready-to-show)
    autoHideMenuBar: false,
    webPreferences: {
      preload: PRELOAD_SCRIPT,
      // BEZBEDNOST — ovo su podrazumevane vrednosti modernog Electrona, ali ih
      // pišemo eksplicitno da bi se videlo šta znače:
      contextIsolation: true, // stranica i preload imaju ODVOJENE JS svetove
      nodeIntegration: false, // stranica nema require(), fs, child_process...
      sandbox: true, // renderer radi u Chromium sandbox-u (kao tab u pregledaču)
      spellcheck: false, // provera pravopisa u kodu samo smeta
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (IS_DEV) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  // loadFile učitava lokalni HTML preko file:// protokola.
  mainWindow.loadFile(RENDERER_HTML);
  mainWindow.webContents.on('did-finish-load', () => { stopReview(); terminal.dispose(); programs.stop(); projectLanguages.dispose(); });
  mainWindow.webContents.on('render-process-gone', () => { stopReview(); terminal.dispose(); programs.stop(); javaLanguage.dispose(); projectLanguages.dispose(); });

  // --- BEZBEDNOST: stranica ne sme da "odluta" na drugi sajt -------------------
  // Klik na link (npr. u hover-u Monaca) otvara sistemski pregledač, ne naš prozor.
  mainWindow.webContents.on('will-navigate', (event, legacyUrl) => {
    const url = event.url || legacyUrl;
    if (url !== mainWindow.webContents.getURL()) {
      event.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' }; // nikad ne otvaramo nove Electron prozore iz stranice
  });

  // --- Zaštita nesačuvanog koda pri zatvaranju prozora ---------------------------
  mainWindow.on('close', (event) => {
    if (!hasUnsavedChanges || IS_SMOKE) return;
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      buttons: ['Zatvori bez čuvanja', 'Otkaži'],
      defaultId: 1,
      cancelId: 1,
      title: 'Nesačuvane izmene',
      message: 'Neki fajlovi imaju nesačuvane izmene.',
      detail: 'Ako zatvorite prozor, izmene će biti izgubljene. (U Vim-u: :wa čuva sve.)',
    });
    if (choice === 1) event.preventDefault();
  });

  mainWindow.on('closed', () => {
    stopReview();
    terminal.dispose();
    mainWindow = null;
  });

  if (IS_SMOKE) attachSmokeTest({ app, ipcMain, win: mainWindow });
}

function openReviewPreview(origin, onClosed) {
  const { randomUUID } = require('node:crypto');
  const preview = new BrowserWindow({
    parent: mainWindow, width: 1100, height: 760, title: 'RCode · Pregled testne aplikacije',
    webPreferences: { partition: 'rcode-review-' + randomUUID(), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const contents = preview.webContents;
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  const session = contents.session;
  const allowed = (url) => {
    try {
      const address = new URL(url);
      return address.origin === origin || address.origin === origin.replace(/^http:/, 'ws:');
    } catch { return false; }
  };
  session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !allowed(details.url) }));
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  session.on('will-download', (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, url) => { if (!allowed(url)) event.preventDefault(); });
  contents.on('will-redirect', (event, url) => { if (!allowed(url)) event.preventDefault(); });
  preview.removeMenu();
  preview.once('closed', onClosed);
  preview.loadURL(origin).catch((error) => {
    if (!preview.isDestroyed()) console.error('Pregled testne aplikacije:', error.message);
  });
  return preview;
}

function installMenu() {
  const template = buildMenuTemplate({
    platform: process.platform,
    vimEnabled,
    // Meni ne izvršava komande sam — šalje ID rendereru (vidi menu.js).
    send: (commandId) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('menu:command', commandId);
    },
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

registerIpcHandlers({
  ipcMain,
  dialog,
  getWindow: () => mainWindow,
  workspace,
  toolchain,
  programs,
  terminal,
  reviewSandbox,
  javaLanguage,
  projectLanguages,
  rendererFile: RENDERER_HTML,
  exam,
  appInfo: {
    examplesDir: EXAMPLES_DIR,
    platform: process.platform,
    isSmoke: IS_SMOKE,
    isDev: IS_DEV,
    demoStudent: demo?.credentials,
    windowsDemo,
    appVersion: app.getVersion(),
    versions: {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
    },
  },
  onDirtyChanged: (dirty) => {
    hasUnsavedChanges = dirty;
    // Tačkica u dugmetu za zatvaranje prozora — postoji samo na macOS-u.
    if (mainWindow && typeof mainWindow.setDocumentEdited === 'function') mainWindow.setDocumentEdited(dirty);
  },
  onVimStateChanged: (enabled) => {
    vimEnabled = enabled;
    const item = Menu.getApplicationMenu() && Menu.getApplicationMenu().getMenuItemById('view.toggleVim');
    if (item) item.checked = enabled;
  },
});

// Electron je spreman tek posle 'ready' događaja — tek tada smemo da pravimo prozore.
app.whenReady().then(async () => {
  if (demo) process.env.VIMKOD_API_URL = await demo.start(IS_SMOKE ? 20_000 : undefined);
  installMenu();
  createWindow();

  // macOS: klik na ikonicu u Dock-u ponovo otvara prozor ako nijedan nije otvoren.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((error) => {
  console.error(error);
  app.exit(1);
});

// Kad se zatvore svi prozori: zaustavi program koji eventualno radi i izađi
// (na macOS-u je konvencija da aplikacija ostaje aktivna u Dock-u).
app.on('window-all-closed', () => {
  toolchain.dispose();
  programs.stop();
  projectLanguages.dispose();
  if (process.platform !== 'darwin' || IS_SMOKE) app.quit();
});

let cleanupAtQuit;
let reviewCleanupFinished = false;
app.on('before-quit', (event) => {
  if (reviewSandbox.current && !reviewCleanupFinished) {
    event.preventDefault();
    cleanupAtQuit ??= stopReview().then(() => {
      reviewCleanupFinished = true;
      app.quit();
    });
  }
  javaLanguage.dispose();
  projectLanguages.dispose();
  terminal.dispose();
  toolchain.dispose();
  programs.stop();
});

/**
 * Integracioni test MAIN procesa i PRELOAD-a — bez pokretanja Electrona.
 *
 * Kako? Umesto pravog modula 'electron' podmećemo LAŽNI (fake) objekat sa
 * istim funkcijama (app, BrowserWindow, ipcMain, Menu...). Zatim:
 *   1. učitamo src/main/main.js -> on registruje IPC handlere u lažni ipcMain;
 *   2. izvršimo src/preload/preload.js u izolovanom kontekstu (vm), gde
 *      require sme da učita SAMO 'electron' — isto ograničenje kao sandbox;
 *   3. pozivamo funkcije iz window.electronAPI i proveravamo da poruke
 *      stvarno stižu do handlera i da se vraćaju ispravni rezultati.
 *
 * Tako proveravamo "ugovor" između renderera i main procesa (imena kanala,
 * argumente, bezbednosne provere) i pre prvog pokretanja aplikacije.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const http = require('node:http');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const EXAMPLES = path.join(ROOT, 'examples');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'rcode-profile-test-'));
const legacyProfile = path.join(appData, 'VimKod');
fs.mkdirSync(legacyProfile);
test.after(() => fs.rmSync(appData, { recursive: true }));
const appPaths = { appData, userData: path.join(appData, 'RCode') };

// ---------------------------------------------------------------------------
// Lažni Electron
// ---------------------------------------------------------------------------
const handlers = new Map(); // ipcMain.handle
const listeners = new Map(); // ipcMain.on / once
const rendererListeners = new Map(); // ipcRenderer.on
const windows = [];
let readyResolve;
const ready = new Promise((resolve) => (readyResolve = resolve));
let applicationMenu = null;
let trustedUrl = 'file:///nepoznato';

class FakeWebContents extends EventEmitter {
  mainFrame = { url: '' };

  send(channel, payload) {
    for (const listener of rendererListeners.get(channel) || []) listener({ sender: 'fake' }, payload);
  }
  setWindowOpenHandler(fn) {
    this.windowOpenHandler = fn;
  }
  getURL() {
    return trustedUrl;
  }
  openDevTools() {}
  toggleDevTools() {}
  reload() {}
}

class FakeBrowserWindow extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.webContents = new FakeWebContents();
    windows.push(this);
  }
  static getAllWindows() {
    return windows;
  }
  loadFile(file) {
    this.loadedFile = file;
    trustedUrl = pathToFileURL(file).href;
    this.webContents.mainFrame.url = trustedUrl;
    return Promise.resolve();
  }
  show() {}
  isDestroyed() {
    return false;
  }
  setDocumentEdited(value) {
    this.documentEdited = value;
  }
}

function findMenuItem(items, id) {
  for (const item of items || []) {
    if (item.id === id) return item;
    const inner = findMenuItem(item.submenu, id);
    if (inner) return inner;
  }
  return null;
}

const fakeElectron = {
  app: {
    whenReady: () => ready,
    on: () => {},
    getAppPath: () => ROOT,
    getVersion: () => '1.0.0',
    getPath: (name) => appPaths[name],
    setPath: (name, directory) => { appPaths[name] = directory; },
    quit: () => {},
    exit: () => {},
  },
  BrowserWindow: FakeBrowserWindow,
  Menu: {
    buildFromTemplate: (template) => ({ template, getMenuItemById: (id) => findMenuItem(template, id) }),
    setApplicationMenu: (menu) => (applicationMenu = menu),
    getApplicationMenu: () => applicationMenu,
  },
  dialog: {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    showSaveDialog: async () => ({ canceled: true }),
    showMessageBoxSync: () => 1,
  },
  ipcMain: {
    handle: (channel, fn) => handlers.set(channel, fn),
    on: (channel, fn) => listeners.set(channel, fn),
    once: (channel, fn) => listeners.set(channel, fn),
  },
  shell: { openExternal: () => {} },
};

// Svaki require('electron') u main procesu dobija lažni objekat.
const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === 'electron') return fakeElectron;
  return originalLoad.call(this, request, parent, isMain);
};

// Događaj kao da dolazi iz naše stranice (ili sa strane adrese, za bezbednosni test).
const eventFrom = (url) => {
  const sender = windows[0]?.webContents;
  return { sender, senderFrame: sender?.mainFrame.url === url ? sender.mainFrame : { url } };
};

/** Izvršava preload.js kao u sandbox-u i vraća window.electronAPI. */
function loadPreload({ senderUrl } = {}) {
  const exposed = {};
  const ipcRenderer = {
    invoke: async (channel, ...args) => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`Nema handlera za kanal '${channel}'`);
      return handler(eventFrom(senderUrl || trustedUrl), ...args);
    },
    send: (channel, ...args) => {
      const listener = listeners.get(channel);
      if (!listener) throw new Error(`Nema listenera za kanal '${channel}'`);
      listener(eventFrom(senderUrl || trustedUrl), ...args);
    },
    on: (channel, listener) => {
      if (!rendererListeners.has(channel)) rendererListeners.set(channel, new Set());
      rendererListeners.get(channel).add(listener);
    },
    removeListener: (channel, listener) => rendererListeners.get(channel)?.delete(listener),
  };
  const sandboxRequire = (name) => {
    if (name === 'electron') {
      return { contextBridge: { exposeInMainWorld: (key, api) => (exposed[key] = api) }, ipcRenderer };
    }
    throw new Error(`Sandbox: modul '${name}' nije dozvoljen u preload skripti`);
  };
  vm.runInNewContext(read('src/preload/preload.js'), { require: sandboxRequire, console });
  return exposed.electronAPI;
}

// Učitavamo main proces i "pokrećemo" aplikaciju.
require('../src/main/main.js');
readyResolve();

test('RCode koristi postojeći profil sa lokalnim radovima', () => {
  assert.equal(fakeElectron.app.getPath('userData'), legacyProfile);
});

test('prozor se pravi sa bezbednim podešavanjima', async () => {
  await new Promise((r) => setImmediate(r));
  assert.equal(windows.length, 1);
  assert.equal(windows[0].options.title, 'RCode');
  const { webPreferences } = windows[0].options;
  assert.equal(webPreferences.contextIsolation, true);
  assert.equal(webPreferences.nodeIntegration, false);
  assert.equal(webPreferences.sandbox, true);
  assert.ok(fs.existsSync(webPreferences.preload), 'preload putanja mora da postoji');
  assert.ok(fs.existsSync(windows[0].loadedFile), 'index.html mora da postoji');
});

test('stranica ne sme da otvara nove prozore', () => {
  const result = windows[0].webContents.windowOpenHandler({ url: 'https://example.com' });
  assert.deepEqual(result, { action: 'deny' });
});

test('preload učitava SAMO modul electron (ograničenje sandbox-a)', () => {
  // komentare uklanjamo jer se u njima namerno pominje primer pogrešnog require-a
  const code = read('src/preload/preload.js').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  const requires = [...code.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(requires)], ['electron']);
});

test('svaki IPC kanal iz preload-a ima handler u main procesu', () => {
  const source = read('src/preload/preload.js');
  const invoked = [...source.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map((m) => m[1]);
  const sent = [...source.matchAll(/ipcRenderer\.send\('([^']+)'/g)].map((m) => m[1]);
  for (const channel of invoked) assert.ok(handlers.has(channel), `nema ipcMain.handle('${channel}')`);
  // smoke:report se registruje samo u smoke režimu (src/main/smoke-test.js)
  for (const channel of sent.filter((c) => c !== 'smoke:report')) assert.ok(listeners.has(channel), `nema ipcMain.on('${channel}')`);
  assert.match(read('src/main/smoke-test.js'), /ipcMain\.once\('smoke:report'/);
});

test('electronAPI: informacije i čitanje foldera primera', async () => {
  const api = loadPreload();
  const info = await api.getAppInfo();
  assert.equal(info.examplesDir, EXAMPLES);
  const entries = await api.readDirectory(EXAMPLES);
  assert.ok(entries.some((e) => e.name === 'Zdravo.java'));
  assert.match(await api.readFile(path.join(EXAMPLES, 'Zdravo.java')), /class Zdravo/);
});

test('electronAPI: pristup van otvorenog foldera je odbijen', async () => {
  const api = loadPreload();
  await assert.rejects(api.readFile(path.join(os.homedir(), '.bashrc')), /Pristup odbijen/);
  await assert.rejects(api.checkJava(path.join(os.tmpdir(), 'Nesto.java')), /Pristup odbijen/);
});

test('electronAPI: preskače javac za predaju i blokira njeno pokretanje', async (t) => {
  const directory = path.join(legacyProfile, 'pregledi', 'rad-1');
  const file = path.join(directory, 'Main.java');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(file, 'class Main {}');
  t.mock.method(fakeElectron.dialog, 'showOpenDialog', async () => ({ canceled: false, filePaths: [directory] }));
  const api = loadPreload();
  await api.openFolderDialog();
  assert.deepEqual(await api.checkJava(file), {
    skipped: true,
    reason: 'Provera kompajlerom je preskočena za kopiju predaje.',
  });
  await assert.rejects(api.runJava(file), /samo za pregled/);
});

test('electronAPI: profesor pokreće program iz pregleda uz jednu potvrdu, bez terminala', async (t) => {
  const directory = path.join(legacyProfile, 'pregledi', 'rad-2');
  const file = path.join(directory, 'main.js');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(file, "console.log('iz pregleda');");
  const server = http.createServer((request, response) => response
    .writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ token: 't', uloga: 'PROFESOR' })));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const previousUrl = process.env.VIMKOD_API_URL;
  process.env.VIMKOD_API_URL = `http://127.0.0.1:${server.address().port}`;
  const api = loadPreload();
  t.after(async () => {
    await api.examLogout();
    if (previousUrl === undefined) delete process.env.VIMKOD_API_URL; else process.env.VIMKOD_API_URL = previousUrl;
    server.closeAllConnections();
    server.close();
  });
  t.mock.method(fakeElectron.dialog, 'showOpenDialog', async () => ({ canceled: false, filePaths: [directory] }));
  let answer = 1;
  const confirm = t.mock.method(fakeElectron.dialog, 'showMessageBoxSync', () => answer);
  await api.openFolderDialog();
  await assert.rejects(api.runProgram(file), /samo za pregled/);
  assert.equal(confirm.mock.callCount(), 0);

  await api.examLogin('profesor@example.test', 'lozinka', false);
  await assert.rejects(api.runProgram(file), /otkazano/);
  answer = 0;
  const run = async () => {
    const events = [];
    let off;
    const done = new Promise((resolve) => {
      off = api.onRunEvent((event) => {
        events.push(event);
        if (event.type === 'exit') resolve();
      });
    });
    await api.runProgram(file);
    await done;
    off();
    return events.filter((event) => event.type === 'output').flatMap((event) => event.segments).map(({ text }) => text).join('');
  };
  assert.match(await run(), /iz pregleda/);
  assert.match(await run(), /iz pregleda/);
  assert.equal(confirm.mock.callCount(), 2, 'jedno odbijanje i jedna potvrda za oba pokretanja');
  await assert.rejects(api.startTerminal(directory, 80, 24), /samo za pregled/);
  await assert.rejects(api.writeFile(file, 'izmena'), /samo za čitanje/);
});

test('IPC poruke sa strane adrese se odbijaju', async () => {
  const api = loadPreload({ senderUrl: 'https://napadac.example' });
  await assert.rejects(api.getAppInfo(), /nepoznatog izvora/);
  await assert.rejects(api.runProgram(path.join(EXAMPLES, 'Zdravo.java')), /nepoznatog izvora/);
  await assert.rejects(loadPreload().runProgram(path.join(os.tmpdir(), 'izvan.js')), /Pristup odbijen/);
  await assert.rejects(api.projectLanguage(EXAMPLES, path.join(EXAMPLES, 'main.cpp'), [], 'sync'), /nepoznatog izvora/);
  await assert.rejects(loadPreload().projectLanguage(EXAMPLES, path.join(os.tmpdir(), 'izvan.cpp'), [], 'sync'), /Pristup odbijen/);
});

test('stanje "nesačuvano" i Vim čekboks u meniju', () => {
  const api = loadPreload();
  api.setDirty(true);
  assert.equal(windows[0].documentEdited, true);
  api.setVimState(false);
  assert.equal(applicationMenu.getMenuItemById('view.toggleVim').checked, false);
  api.setVimState(true);
  api.setDirty(false);
});

test('electronAPI: F5 tok od preload-a do Jave i nazad (događaji preko webContents.send)', async (t) => {
  const api = loadPreload();
  const jdk = await api.detectJava();
  if (!jdk.available) return t.skip('JDK nije pronađen');
  const events = [];
  const done = new Promise((resolve) => {
    const off = api.onRunEvent((e) => {
      events.push(e);
      if (e.type === 'exit') {
        off();
        resolve();
      }
    });
  });
  const runId = await api.runProgram(path.join(EXAMPLES, 'Zdravo.java'));
  await done;
  assert.ok(events.every((e) => e.runId === runId));
  const stdout = events.filter((e) => e.type === 'output').flatMap((e) => e.segments).map((s) => s.text).join('');
  assert.match(stdout, /Zdravo, Đorđe!/);
  assert.ok(events.some((event) => event.type === 'compiled' && event.ok));
  assert.equal(events.at(-1).code, 0);
  return undefined;
});

test('electronAPI: javac provera primera sa greškama', async (t) => {
  const api = loadPreload();
  if (!(await api.detectJava()).available) return t.skip('JDK nije pronađen');
  const result = await api.checkJava(path.join(EXAMPLES, 'KompajlerskeGreske.java'));
  const errors = result.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(errors.length, 3);
  assert.deepEqual(errors.map((d) => d.line), [15, 16, 19]);
  return undefined;
});

// ---------------------------------------------------------------------------
// Meni: ispravne prečice, bez sukoba sa Vim-om
// ---------------------------------------------------------------------------
const { buildMenuTemplate } = require('../src/main/menu.js');
const MODIFIERS = new Set(['Command', 'Cmd', 'Control', 'Ctrl', 'CommandOrControl', 'CmdOrCtrl', 'Alt', 'Option', 'AltGr', 'Shift', 'Super', 'Meta']);
const KEY_RE = /^([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Plus|Space|Tab|Backspace|Delete|Insert|Return|Enter|Up|Down|Left|Right|Home|End|PageUp|PageDown|Escape|Esc|[`~!@#$%^&*()\-_=[\]{};:'",.<>/?\\|])$/;
const VALID_ROLES = new Set(['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll', 'quit', 'zoomIn', 'zoomOut', 'resetZoom', 'togglefullscreen', 'appMenu', 'toggleDevTools', 'reload']);

function allItems(items, out = []) {
  for (const item of items) {
    out.push(item);
    if (Array.isArray(item.submenu)) allItems(item.submenu, out);
  }
  return out;
}

for (const platform of ['win32', 'linux', 'darwin']) {
  test(`meni (${platform}): ispravne prečice i role, bez Ctrl+slovo koje koristi Vim`, () => {
    const sentCommands = [];
    const items = allItems(buildMenuTemplate({ platform, send: (id) => sentCommands.push(id) }));
    for (const item of items) {
      if (item.role) assert.ok(VALID_ROLES.has(item.role), `nepoznata rola: ${item.role}`);
      if (!item.accelerator) continue;
      const parts = item.accelerator.split('+');
      const key = parts.pop();
      assert.ok(parts.every((p) => MODIFIERS.has(p)), `loš modifikator u ${item.accelerator}`);
      assert.match(key, KEY_RE, `loš taster u ${item.accelerator}`);
      // AltGr = Ctrl+Alt na srpskom rasporedu -> nikad Ctrl+Alt
      assert.ok(!(parts.some((p) => /Ctrl|Control/.test(p)) && parts.includes('Alt')), `Ctrl+Alt prečica: ${item.accelerator}`);
      // Ctrl + slovo koje Vim koristi (Ctrl+R redo, Ctrl+V blok, Ctrl+W...) je zabranjeno
      if (platform !== 'darwin' && parts.length === 1 && /Ctrl|Control/.test(parts[0])) {
        assert.ok(!/^[ABCDEFINOPQRTUVWXY]$/.test(key), `prečica ${item.accelerator} se bije sa Vim-om`);
      }
    }
    // Stavke menija Izmeni na Windows/Linux-u ne smeju da "kradu" Ctrl+C/V/Z
    for (const item of items.filter((i) => ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].includes(i.role))) {
      assert.equal(item.registerAccelerator === false, platform !== 'darwin', `rola ${item.role}`);
    }
  });
}

test('sve komande iz menija, Vim-a i dugmadi postoje u rendereru', () => {
  const app = read('src/renderer/js/app.js');
  const registered = new Set([...app.matchAll(/reg\(\s*'([\w.]+)'/g)].map((m) => m[1]));
  const used = new Set([
    ...[...read('src/main/menu.js').matchAll(/cmd\('([\w.]+)'\)/g)].map((m) => m[1]),
    ...[...read('src/renderer/js/editor/vim-controller.js').matchAll(/run\('([\w.]+)'/g)].map((m) => m[1]),
    ...[...app.matchAll(/on\('[\w-]+', '([\w.]+)'\)/g)].map((m) => m[1]),
    ...[...read('src/renderer/js/ui/statusbar.js').matchAll(/execute\('([\w.]+)'\)/g)].map((m) => m[1]),
  ]);
  assert.ok(used.size > 20, `pronađeno samo ${used.size} komandi`);
  for (const id of used) assert.ok(registered.has(id), `komanda '${id}' se koristi, ali nije registrovana u app.js`);
});

test('index.html i components/: svi <script> i id-jevi koje JS traži postoje', () => {
  const html = read('src/renderer/index.html').replace(/<div data-component="([\w-]+)"><\/div>/g, (_, name) =>
    read(`src/renderer/components/${name}.html`));
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]).filter((s) => !s.includes('node_modules'));
  for (const src of scripts) assert.ok(fs.existsSync(path.join(ROOT, 'src/renderer', src)), `nema fajla ${src}`);
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const jsDir = path.join(ROOT, 'src/renderer/js');
  const jsFiles = fs.readdirSync(jsDir, { recursive: true }).filter((f) => f.endsWith('.js'));
  for (const file of jsFiles) {
    for (const m of fs.readFileSync(path.join(jsDir, file), 'utf8').matchAll(/VK\.\$\('([\w-]+)'\)/g)) {
      assert.ok(ids.has(m[1]), `${file} traži #${m[1]}, a toga nema u index.html ni u components/`);
    }
  }
});

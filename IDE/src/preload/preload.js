/**
 * ============================================================================
 *  preload.js — MOST između renderera (stranice) i main procesa
 * ============================================================================
 *
 *  Preload se izvršava u rendereru PRE stranice, ali u odvojenom "svetu"
 *  (contextIsolation). Ima pristup Electron IPC-u, a stranica nema.
 *  Preko contextBridge.exposeInMainWorld izlažemo stranici TAČNO ONE funkcije
 *  koje joj trebaju — kao "šalter" sa jasnim spiskom usluga (obrazac Fasada).
 *
 *  ŠTA NIKAKO NE RADITI:
 *    exposeInMainWorld('ipc', ipcRenderer)   // stranica bi mogla da šalje BILO ŠTA
 *  Umesto toga: po jedna funkcija za svaku dozvoljenu akciju (ispod).
 *
 *  OGRANIČENJE SANDBOX-A (Electron 45): sandboxed preload sme da učita SAMO
 *  modul 'electron'. Zato su imena kanala napisana ovde direktno, a ne u
 *  zajedničkom fajlu — require('./kanali') bi ovde pukao i window.electronAPI
 *  ne bi postojao (test/preload.test.js to proverava).
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Pretplata na događaje iz main procesa. Vraća funkciju za odjavu.
 * Callback-u NE prosleđujemo Electron-ov event objekat (u njemu je i
 * `sender`, preko kog bi stranica mogla da šalje proizvoljne poruke).
 */
function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('electronAPI', {
  // --- informacije ---------------------------------------------------------
  getAppInfo: () => ipcRenderer.invoke('app:get-info'),

  // --- dijalozi ----------------------------------------------------------------
  openFileDialog: () => ipcRenderer.invoke('dialog:open-file'),
  openFolderDialog: () => ipcRenderer.invoke('dialog:open-folder'),
  saveFileAs: (suggestedName, content) => ipcRenderer.invoke('dialog:save-as', suggestedName, content),

  // --- fajlovi (main proces proverava da li je putanja dozvoljena) ------------
  readDirectory: (dirPath) => ipcRenderer.invoke('fs:read-directory', dirPath),
  searchProject: (root, query, inContents, documents) => ipcRenderer.invoke('project:search', root, query, inContents, documents),
  createJava: (root, file, name, isPackage) => ipcRenderer.invoke('project:create-java', root, file, name, isPackage),
  readFile: (filePath) => ipcRenderer.invoke('fs:read-file', filePath),
  writeFile: (filePath, content) => ipcRenderer.invoke('fs:write-file', filePath, content),

  startTerminal: (cwd, cols, rows) => ipcRenderer.invoke('terminal:start', cwd, cols, rows),
  writeTerminal: (data) => ipcRenderer.invoke('terminal:write', data),
  resizeTerminal: (cols, rows) => ipcRenderer.invoke('terminal:resize', cols, rows),
  onTerminalEvent: (callback) => subscribe('terminal:event', callback),
  startReviewTerminal: (directory, cols, rows) => ipcRenderer.invoke('review:start', directory, cols, rows),
  writeReviewTerminal: (directory, data) => ipcRenderer.invoke('review:write', directory, data),
  resizeReviewTerminal: (directory, cols, rows) => ipcRenderer.invoke('review:resize', directory, cols, rows),
  onReviewTerminalEvent: (callback) => subscribe('review:terminal-event', callback),
  previewReview: (directory, port) => ipcRenderer.invoke('review:preview', directory, port),
  stopReviewTerminal: () => ipcRenderer.invoke('review:stop'),

  examIdentity: () => ipcRenderer.invoke('exam:identity'),
  examLogin: (email, password, resume) => ipcRenderer.invoke('exam:login', email, password, resume),
  examWindowsDemoLogin: () => ipcRenderer.invoke('exam:windows-demo-login'),
  examLogout: () => ipcRenderer.invoke('exam:logout'),
  examRequest: (method, route, body) => ipcRenderer.invoke('exam:request', method, route, body),
  examPrepare: (zadatakId, serverCopy) => ipcRenderer.invoke('exam:prepare', zadatakId, serverCopy),
  examSync: (final, poIsteku) => ipcRenderer.invoke('exam:sync', final, poIsteku),
  examNewSource: () => ipcRenderer.invoke('exam:new-source'),
  examPublish: (naziv, grupaId) => ipcRenderer.invoke('exam:publish', naziv, grupaId),
  examReview: (itemId, task) => ipcRenderer.invoke('exam:review', itemId, task),
  examCopyReviewLocally: (directory) => ipcRenderer.invoke('exam:copy-review-locally', directory),
  examCloseReview: (directory) => ipcRenderer.invoke('exam:close-review', directory),
  examDownload: (predmetId, filters) => ipcRenderer.invoke('exam:download', predmetId, filters),

  // --- Java ----------------------------------------------------------------------
  detectJava: (refresh) => ipcRenderer.invoke('java:detect', !!refresh),
  checkJava: (filePath) => ipcRenderer.invoke('java:check', filePath),
  javaLanguage: (root, documents, file, method, position, options) =>
    ipcRenderer.invoke('java:language', root, documents, file, method, position, options),
  projectLanguage: (root, file, documents, method, position) => ipcRenderer.invoke('language:project', root, file, documents, method, position),
  resetProjectLanguages: () => ipcRenderer.invoke('language:reset'),
  onLanguageDiagnostics: (callback) => subscribe('language:diagnostics', callback),
  runJava: (filePath) => ipcRenderer.invoke('java:run', filePath),
  runProgram: (filePath, mode, breakpoints) => ipcRenderer.invoke('program:run', filePath, mode, breakpoints),
  stopProgram: () => ipcRenderer.send('java:stop'),
  stopJava: () => ipcRenderer.send('java:stop'),
  sendStdin: (text) => ipcRenderer.send('java:stdin', String(text)),
  closeStdin: () => ipcRenderer.send('java:stdin-close'),
  onRunEvent: (callback) => subscribe('java:run-event', callback),

  // --- meni i stanje prozora ---------------------------------------------------------
  onMenuCommand: (callback) => subscribe('menu:command', callback),
  setDirty: (dirty) => ipcRenderer.send('app:set-dirty', !!dirty),
  setVimState: (enabled) => ipcRenderer.send('app:vim-state', !!enabled),

  // --- smoke test ------------------------------------------------------------------
  reportSmoke: (report) => ipcRenderer.send('smoke:report', report),
});

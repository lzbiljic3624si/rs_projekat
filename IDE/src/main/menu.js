/**
 * ============================================================================
 *  menu.js — meni aplikacije (Fajl, Izmeni, Prikaz, Pokreni, Pomoć)
 * ============================================================================
 *
 *  ZAŠTO SVOJ MENI, A NE PODRAZUMEVANI?
 *  Electron-ov podrazumevani meni ima prečice koje se "biju" sa Vim-om:
 *    Ctrl+R  = Reload prozora     <-> u Vim-u: redo (ponovi poništeno)
 *    Ctrl+W  = Zatvori prozor     <-> u Vim-u (insert): obriši reč unazad
 *  Student pritisne Ctrl+R da vrati izmenu, a ceo prozor se ponovo učita
 *  i nesačuvan kod nestane! Zato pravimo svoj meni po ovim pravilima:
 *
 *    1. Nijedna prečica oblika Ctrl+<slovo> koje Vim koristi (R, W, V, O, N,
 *       B, F, D, U, A, X...). Koristimo F-tastere, Ctrl+S i Ctrl+Shift+<slovo>.
 *    2. Nikada Ctrl+Alt+<slovo>: na srpskom (latiničnom) rasporedu tastature
 *       AltGr = Ctrl+Alt, pa bi npr. Ctrl+Alt+V "pojeo" znak @ (AltGr+V),
 *       a Ctrl+Alt+B znak { — Java bez { i @ ne može da se kuca!
 *    3. Stavke menija Izmeni (Ctrl+C/V/Z...) na Windows-u i Linux-u imaju
 *       registerAccelerator: false — prečica se PRIKAZUJE u meniju, ali je
 *       meni ne "krade", pa stiže do editora (i do Vim-a: Ctrl+V = vizuelni
 *       blok). Na macOS-u te prečice koriste Cmd, pa sukoba nema.
 *
 *  Stavke menija ne rade ništa same — šalju ID komande rendereru
 *  ('menu:command'), a renderer je izvršava iz svog registra komandi.
 *  Ista komanda se tako poziva i iz menija, i iz palete (F1), i iz Vim-a (:w).
 */
'use strict';

/**
 * @param {object} p
 * @param {string} p.platform            process.platform
 * @param {(id: string) => void} p.send   šalje komandu rendereru
 * @param {boolean} [p.vimEnabled]        početno stanje čekboksa "Vim mod"
 * @returns {Electron.MenuItemConstructorOptions[]}
 */
function buildMenuTemplate({ platform, send, vimEnabled = true }) {
  const isMac = platform === 'darwin';
  const cmd = (id) => () => send(id);
  // Na Windows/Linux-u ne registrujemo Ctrl+C/V/X/Z/Y/A (vidi pravilo 3 gore).
  const editAccel = isMac ? {} : { registerAccelerator: false };
  // '&' ispred slova pravi "mnemonik" (Alt+F otvara meni Fajl) na Windows-u
  // i Linux-u; macOS ih ne koristi, pa ih tamo uklanjamo.
  const label = (text) => (isMac ? text.replace('&', '') : text);

  return [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: label('&Fajl'),
      submenu: [
        { label: 'Novi Java fajl', accelerator: 'CmdOrCtrl+Shift+N', click: cmd('file.new') },
        { label: 'Nova Java klasa…', click: cmd('file.newClass') },
        { label: 'Novi Java paket…', click: cmd('file.newPackage') },
        { label: 'Otvori fajl ili klasu…', accelerator: 'CmdOrCtrl+Shift+O', click: cmd('file.search') },
        { type: 'separator' },
        { label: 'Otvori fajl…', click: cmd('file.open') },
        { label: 'Otvori folder…', click: cmd('file.openFolder') },
        { label: 'Otvori primere', click: cmd('file.openExamples') },
        { type: 'separator' },
        { label: 'Sačuvaj (:w)', accelerator: 'CmdOrCtrl+S', click: cmd('file.save') },
        { label: 'Sačuvaj kao…', accelerator: 'CmdOrCtrl+Shift+S', click: cmd('file.saveAs') },
        { label: 'Sačuvaj sve (:wa)', click: cmd('file.saveAll') },
        { type: 'separator' },
        { label: 'Zatvori tab (:q)', accelerator: 'CmdOrCtrl+F4', click: cmd('file.close') },
        { type: 'separator' },
        // Na Windows/Linux-u Ctrl+Q je u Vim-u vizuelni blok, pa izlaz ostaje Alt+F4.
        isMac ? { role: 'quit', label: 'Izađi' } : { role: 'quit', label: 'Izađi', registerAccelerator: false },
      ],
    },
    {
      label: label('&Izmeni'),
      submenu: [
        { role: 'undo', label: 'Poništi', ...editAccel },
        { role: 'redo', label: 'Ponovi', ...editAccel },
        { type: 'separator' },
        { role: 'cut', label: 'Iseci', ...editAccel },
        { role: 'copy', label: 'Kopiraj', ...editAccel },
        { role: 'paste', label: 'Nalepi', ...editAccel },
        { role: 'selectAll', label: 'Izaberi sve', ...editAccel },
        { type: 'separator' },
        // Pretragu nudimo kao komandu editora (u Vim-u se traži sa / i ?).
        { label: 'Pronađi', click: cmd('edit.find') },
        { label: 'Zameni', click: cmd('edit.replace') },
        { label: 'Pronađi u projektu…', accelerator: 'CmdOrCtrl+Shift+F', click: cmd('edit.searchProject') },
        { label: 'Formatiraj kod', click: cmd('edit.format') },
        { label: 'Brze ispravke', accelerator: 'Alt+Enter', click: cmd('edit.quickFix') },
        { label: 'Preimenuj Java simbol', click: cmd('edit.rename') },
      ],
    },
    {
      label: label('&Prikaz'),
      submenu: [
        { label: 'Paleta komandi', accelerator: 'CmdOrCtrl+Shift+P', click: cmd('view.commandPalette') },
        { type: 'separator' },
        { label: 'Explorer', accelerator: 'CmdOrCtrl+Shift+E', click: cmd('view.toggleSidebar') },
        { label: 'Donji panel', accelerator: 'CmdOrCtrl+J', click: cmd('view.togglePanel') },
        { label: 'Problemi', accelerator: 'CmdOrCtrl+Shift+M', click: cmd('view.showProblems') },
        { label: 'Izlaz', accelerator: 'CmdOrCtrl+Shift+U', click: cmd('view.showOutput') },
        { label: 'Terminal', click: cmd('view.showTerminal') },
        { type: 'separator' },
        // Čekboks bez prečice: Vim se uključuje i klikom na oznaku moda u statusnoj traci.
        { id: 'view.toggleVim', label: 'Vim mod', type: 'checkbox', checked: vimEnabled, click: cmd('view.toggleVim') },
        { label: 'Relativni brojevi linija', click: cmd('view.toggleRelativeNumbers') },
        { label: 'Prezentacijski mod (veliki font + tasteri)', click: cmd('view.presenterMode') },
        { type: 'separator' },
        { role: 'zoomIn', label: 'Uvećaj' },
        { role: 'zoomOut', label: 'Umanji' },
        { role: 'resetZoom', label: 'Podrazumevana veličina' },
        { role: 'togglefullscreen', label: 'Ceo ekran' },
      ],
    },
    {
      label: label('P&okreni'),
      submenu: [
        { label: 'Pokreni program ili projekat', accelerator: 'F5', click: cmd('run.start') },
        { label: 'Pokreni (IntelliJ prečica)', accelerator: 'Shift+F10', click: cmd('run.start') },
        { label: 'Pokreni testove projekta', click: cmd('run.test') },
        { label: 'Kompajliraj Java projekat', click: cmd('run.build') },
        { label: 'Zaustavi', accelerator: 'Shift+F5', click: cmd('run.stop') },
        { type: 'separator' },
        { label: 'Proveri kompajlerom (:make)', accelerator: 'CmdOrCtrl+Shift+B', click: cmd('run.check') },
      ],
    },
    {
      label: 'Debugger',
      submenu: [
        { label: 'Pokreni Java debugger', accelerator: 'Shift+F9', click: cmd('debug.start') },
        { label: 'Postavi ili ukloni tačku prekida', click: cmd('debug.breakpoint') },
        { label: 'Nastavi izvršavanje', click: cmd('debug.continue') },
        { label: 'Pređi preko poziva', click: cmd('debug.stepOver') },
        { label: 'Uđi u poziv', click: cmd('debug.stepInto') },
        { label: 'Prikaži lokalne promenljive', click: cmd('debug.locals') },
        { label: 'Prikaži stek poziva', click: cmd('debug.stack') },
      ],
    },
    {
      label: label('Po&moć'),
      submenu: [
        { label: 'Provera okruženja', click: cmd('help.checkEnvironment') },
        { label: 'Prečice i Vim komande', click: cmd('help.shortcuts') },
        { type: 'separator' },
        { label: 'Developer Tools', accelerator: 'CommandOrControl+Shift+I', click: (_item, win) => win && win.webContents.toggleDevTools() },
        // Ponovno učitavanje namerno BEZ prečice (Ctrl+R je Vim redo), i preko renderera:
        // on zna da li ima nesačuvanih izmena i pita pre nego što ih izgubi.
        { label: 'Ponovo učitaj prozor', click: cmd('app.reload') },
      ],
    },
  ];
}

module.exports = { buildMenuTemplate };

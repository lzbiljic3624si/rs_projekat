/**
 * ============================================================================
 *  app.js — POKRETANJE renderera: pravi editor i povezuje sve delove
 * ============================================================================
 *
 *  Ovo je "composition root": jedino mesto koje zna za SVE module. Ostali
 *  moduli dobijaju zavisnosti kroz konstruktor (new X({ editor, documents...}))
 *  i ne traže ih sami — zato su nezavisni i lako zamenljivi.
 *
 *  Redosled:
 *    1. HTML komponente (components/*.html), pa provera preload API-ja (window.electronAPI)
 *    2. učitavanje Monaca i monaco-vim-a (AMD)
 *    3. editor + moduli + komande
 *    4. Explorer sa primerima, prvi fajl, Vim
 *    5. (samo za npm run smoke) provere i izveštaj
 */
(function () {
  'use strict';
  const VK = window.RCode;
  const config = VK.config;

  main().catch((err) => showFatal(err));

  async function main() {
    await VK.loadComponents();
    const api = window.electronAPI;
    if (!api) {
      throw new Error(
        'window.electronAPI ne postoji — preload skripta nije učitana.\n' +
          'Proverite src/preload/preload.js i konzolu u DevTools-u (Ctrl+Shift+I).',
      );
    }
    const info = await api.getAppInfo();
    VK.platform = info.platform;

    const { monaco, MonacoVim } = await VK.loadMonaco();

    // ---- 1) Editor -------------------------------------------------------------------
    VK.theme.register(monaco);
    const editor = monaco.editor.create(VK.$('editor'), {
      model: null, // modele (fajlove) dodaje Documents
      theme: VK.theme.name,
      automaticLayout: true, // Monaco sam prati promenu veličine kontejnera
      fontFamily: "'JetBrains Mono', 'Cascadia Code', 'Fira Code', Consolas, 'DejaVu Sans Mono', monospace",
      fontSize: config.editor.fontSize,
      fontLigatures: true,
      minimap: { enabled: config.editor.minimap },
      rulers: [config.editor.ruler],
      renderWhitespace: 'selection',
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: true, indentation: true },
      stickyScroll: { enabled: true },
      smoothScrolling: true,
      cursorSmoothCaretAnimation: 'on',
      mouseWheelZoom: true, // Ctrl + točkić menja veličinu fonta
      scrollBeyondLastLine: false,
      fixedOverflowWidgets: true,
      padding: { top: 6 },
    });

    // ---- 2) Moduli (svaki dobija samo ono što mu treba) ------------------------------
    const documents = new VK.Documents({ monaco, editor, api });
    const lint = new VK.LintManager({ monaco, documents, api, config });
    const vim = new VK.VimController({ editor, MonacoVim, cmdlineNode: VK.$('vim-cmdline'), commands: VK.commands });
    const panel = new VK.PanelView({ monaco, editor, documents, config });
    const layout = new VK.Layout();
    const presenter = new VK.Presenter({ editor, config, overlay: VK.$('keys-overlay') });
    const tabs = new VK.TabsView({ container: VK.$('tabs'), documents, commands: VK.commands });
    const explorer = new VK.ExplorerView({ treeContainer: VK.$('explorer-tree'), rootLabel: VK.$('explorer-root-name'), api, documents });
    const run = new VK.RunController({ api, documents, panel, lint, explorer });
    const statusbar = new VK.StatusBarView({ editor, documents, vim, lint, panel, run, presenter, commands: VK.commands });

    // Sve je dostupno i iz DevTools konzole, za eksperimente na času:
    //   RCode.app.editor.getValue()   RCode.app.monaco.editor.getModelMarkers({})
    const app = { api, info, monaco, MonacoVim, editor, documents, lint, vim, panel, run, layout, presenter, tabs, explorer, statusbar };
    VK.registerJavaLanguage(app);
    VK.registerProjectLanguage(app);
    app.terminal = new VK.TerminalView({ api, panel, explorer });
    VK.app = app;
    app.exam = new VK.ExamView(app);
    app.debug = VK.javaDebug(app);

    // ---- 3) Vim: uključuje se tek kad postoji otvoren fajl (model) --------------------
    let vimWanted = config.vimEnabledByDefault;
    const vimContext = editor.createContextKey('rcodeVim', vimWanted);
    const applyVim = () => {
      if (vimWanted && !vim.enabled && editor.getModel()) vim.enable();
      if (!vimWanted && vim.enabled) vim.disable();
    };
    vim.on('enabled-changed', (enabled) => {
      api.setVimState(enabled);
      vimContext.set(enabled);
    });
    documents.on('activated', applyVim);
    app.toggleVim = () => {
      vimWanted = !vimWanted;
      applyVim();
      if (vimWanted && !vim.enabled) VK.toast('Vim će se uključiti kad otvorite fajl.');
      editor.focus();
    };
    app.onExamStart = () => {
      vimWanted = false;
      applyVim();
    };

    registerCommands(app);
    registerEditorActions(app);
    wireButtons(app);
    let lastShift = 0;
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Shift') lastShift = 0;
    });
    document.addEventListener('keyup', (event) => {
      if (event.key !== 'Shift' || event.ctrlKey || event.altKey || event.metaKey ||
          !editor.hasTextFocus() || document.querySelector('dialog[open]')) return;
      const now = performance.now();
      if (lastShift && now - lastShift < 350) {
        lastShift = 0;
        VK.commands.execute('file.search');
      } else lastShift = now;
    });
    api.onMenuCommand((id) => VK.commands.execute(id));

    // ---- 4) Naslov prozora, "Dobrodošli" ekran i stanje nesačuvanih izmena -------------
    const updateChrome = () => {
      const doc = documents.active;
      VK.$('welcome').hidden = !!doc;
      document.title = doc ? `${doc.name}${documents.isDirty(doc) ? ' ●' : ''} — RCode` : 'RCode';
      api.setDirty(documents.anyDirty()); // main proces pita pre zatvaranja prozora
    };
    for (const event of ['activated', 'dirty-changed', 'closed', 'renamed']) documents.on(event, updateChrome);
    explorer.on('root-changed', () => {
      const left = documents.closeOutside(explorer.root.path);
      if (left.length) VK.toast(`Ostali su otvoreni zbog nesačuvanih izmena: ${left.map((doc) => doc.name).join(', ')}`, 'warning', 6000);
    });
    documents.on('saved', (doc, { silent } = {}) => !silent && VK.toast(`Sačuvano: ${doc.name}`, 'success', 1600));

    VK.$('loading').hidden = true;
    updateChrome();

    api.detectJava().then((jdk) => statusbar.setJavacInfo(jdk), (err) => statusbar.setJavacInfo({ available: false, reason: VK.errorMessage(err) }));

    // ---- 5) Primeri i prvi fajl ----------------------------------------------------------
    await explorer.setRoot(info.examplesDir, 'primeri');
    if (config.openOnStartup) {
      await documents.open(VK.joinPath(info.examplesDir, config.openOnStartup)).catch((err) => console.warn(err));
    }
    applyVim();
    api.setVimState(vim.enabled); // čekboks "Vim mod" u meniju prati stvarno stanje

    if (info.demoStudent) {
      app.exam.toggle(true);
      await app.exam.run(() => app.exam.signIn(info.demoStudent.email, info.demoStudent.password));
    } else if (info.windowsDemo) {
      app.exam.toggle(true);
      await app.exam.run(() => app.exam.signInWindowsDemo());
    }

    if (info.isSmoke) {
      const report = await VK.smoke.run(app, info);
      api.reportSmoke(report);
    }
  }

  // ===========================================================================
  //  KOMANDE (jedan registar za meni, paletu, Vim i dugmad — vidi core/commands.js)
  // ===========================================================================
  function registerCommands(app) {
    const { api, info, editor, documents, lint, vim, panel, run, layout, presenter, explorer } = app;
    const reg = (id, title, runFn, extra = {}) => VK.commands.register(id, { title, run: runFn, ...extra });
    let relativeNumbers = false;

    // --- Fajl ---------------------------------------------------------------------------
    reg('file.new', 'Novi Java fajl', async () => {
      if (!app.exam.work) return documents.newUntitled();
      if (app.exam.isReadOnly(app.exam.work.directory)) return VK.toast('Ispit je završen.', 'warning');
      await documents.open(await api.examNewSource());
      await explorer.refresh();
      app.exam.autosave();
    });
    reg('file.newClass', 'Nova Java klasa…', () => VK.createJavaSource(app, false));
    reg('file.newPackage', 'Novi Java paket…', () => VK.createJavaSource(app, true));
    reg('file.search', 'Otvori fajl ili klasu…', () => VK.projectSearch(app, false));
    reg('edit.searchProject', 'Pronađi u projektu…', () => VK.projectSearch(app, true));
    reg('edit.format', 'Formatiraj kod', () => editor.getAction('editor.action.formatDocument')?.run());
    reg('edit.quickFix', 'Brze ispravke', () => {
      editor.focus();
      return editor.getAction('editor.action.quickFix')?.run();
    });
    reg('edit.rename', 'Preimenuj Java simbol', () => editor.getAction('editor.action.rename')?.run(),
      { keybindings: [app.monaco.KeyMod.Shift | app.monaco.KeyCode.F6], precondition: 'editorLangId == java && !editorReadonly' });
    reg('file.open', 'Otvori fajl…', async () => {
      const result = await api.openFileDialog();
      if (result) documents.openWithContent(result.path, result.content);
    });
    reg('file.openFolder', 'Otvori folder…', async () => {
      const result = await api.openFolderDialog();
      if (!result) return;
      await explorer.setRoot(result.path, result.name);
      layout.toggleSidebar(true);
    });
    reg('file.openExamples', 'Otvori folder sa primerima', () => explorer.setRoot(info.examplesDir, 'primeri'));
    reg(
      'file.openByName',
      'Otvori fajl po imenu (:e)',
      async (name) => {
        if (!name) return VK.commands.execute('file.open');
        const active = documents.active && documents.active.path;
        const candidates = [
          explorer.findFile(name),
          active ? VK.joinPath(VK.dirname(active), name) : null,
          explorer.root ? VK.joinPath(explorer.root.path, name) : null,
          name,
        ].filter(Boolean);
        for (const candidate of candidates) {
          try {
            return await documents.open(candidate);
          } catch {
            /* probaj sledeću putanju */
          }
        }
        VK.toast(`E484: fajl "${name}" nije pronađen u otvorenom folderu.`, 'warning');
        return undefined;
      },
      { palette: false },
    );
    reg('file.save', 'Sačuvaj', () => documents.save());
    reg('file.saveAs', 'Sačuvaj kao…', () => documents.saveAs());
    reg('file.saveAll', 'Sačuvaj sve', async () => {
      const count = await documents.saveAll();
      if (count === 0) VK.toast('Nema nesačuvanih izmena.');
    });
    reg('file.close', 'Zatvori tab', ({ doc, force = false, fromVim = false } = {}) => {
      const target = doc || documents.active;
      if (!target || documents.close(target, { force })) return true;
      // Fajl ima nesačuvane izmene:
      if (fromVim) {
        // Vim stil: odbij i objasni (kao Vim-ova poruka E37)
        VK.toast(`E37: "${target.name}" ima nesačuvane izmene — :w čuva, :q! zatvara bez čuvanja.`, 'warning', 6000);
        return false;
      }
      // eslint-disable-next-line no-alert
      if (window.confirm(`Fajl "${target.name}" ima nesačuvane izmene.\n\nOK = zatvori BEZ čuvanja\nOtkaži = ostavi otvoren`)) {
        return documents.close(target, { force: true });
      }
      return false;
    });
    reg('file.closeAll', 'Zatvori sve tabove', ({ force = false } = {}) => {
      for (const doc of [...documents.docs]) documents.close(doc, { force });
      const left = documents.docs.length;
      if (left) VK.toast(`E37: ${left} fajl(ova) ima nesačuvane izmene — :wa čuva sve, :qa! zatvara bez čuvanja.`, 'warning', 6000);
      return left === 0;
    });

    // --- Izmeni -------------------------------------------------------------------------
    reg('edit.find', 'Pronađi', () => {
      editor.focus();
      editor.trigger('rcode', 'actions.find', null);
    });
    reg('edit.replace', 'Zameni', () => {
      editor.focus();
      editor.trigger('rcode', 'editor.action.startFindReplaceAction', null);
    });

    // --- Prikaz -------------------------------------------------------------------------
    reg('view.commandPalette', 'Paleta komandi', () => {
      editor.focus();
      editor.trigger('rcode', 'editor.action.quickCommand', null);
    }, { palette: false });
    reg('view.exam', 'Ispitni panel', () => app.exam.toggle());
    reg('view.toggleSidebar', 'Prikaži/sakrij Explorer', () => layout.toggleSidebar());
    reg('view.togglePanel', 'Prikaži/sakrij donji panel', () => panel.toggle());
    reg('view.showProblems', 'Prikaži Probleme', () => panel.show('problems'));
    reg('view.showOutput', 'Prikaži Izlaz', () => panel.show('output'));
    reg('view.showTerminal', 'Otvori terminal', () => app.terminal.open());
    reg('view.toggleVim', 'Uključi/isključi Vim mod', () => app.toggleVim());
    reg('view.toggleRelativeNumbers', 'Relativni brojevi linija (kao :set rnu)', () => {
      relativeNumbers = !relativeNumbers;
      editor.updateOptions({ lineNumbers: relativeNumbers ? 'relative' : 'on' });
    });
    reg('view.presenterMode', 'Prezentacijski mod (veliki font + tasteri)', () => presenter.toggle(),
      { keybindings: [app.monaco.KeyCode.F9], precondition: '!rcodeDebugging' });

    // --- Pokreni ------------------------------------------------------------------------
    reg('run.start', 'Pokreni program ili projekat', () => run.start());
    reg('run.test', 'Pokreni testove projekta', () => run.start('test'));
    reg('run.build', 'Kompajliraj Java projekat', () => run.start('build'));
    reg('debug.start', 'Pokreni Java debugger', () => app.debug.start());
    reg('debug.breakpoint', 'Postavi ili ukloni tačku prekida', () => app.debug.toggle(),
      { keybindings: [app.monaco.KeyMod.CtrlCmd | app.monaco.KeyCode.F8] });
    reg('debug.continue', 'Nastavi izvršavanje', () => app.debug.command('cont'),
      { keybindings: [app.monaco.KeyCode.F9], precondition: 'rcodeDebugging' });
    reg('debug.stepOver', 'Pređi preko poziva', () => app.debug.command('next'),
      { keybindings: [app.monaco.KeyCode.F8], precondition: 'rcodeDebugging' });
    reg('debug.stepInto', 'Uđi u poziv', () => app.debug.command('step'),
      { keybindings: [app.monaco.KeyCode.F7], precondition: 'rcodeDebugging' });
    reg('debug.locals', 'Prikaži lokalne promenljive', () => app.debug.command('locals'));
    reg('debug.stack', 'Prikaži stek poziva', () => app.debug.command('where'));
    reg('run.stop', 'Zaustavi program', () => run.stop());
    reg('run.check', 'Proveri kompajlerom (javac)', async () => {
      const doc = documents.active;
      if (!doc || !documents.isJava(doc)) return VK.toast('Otvorite Java fajl.', 'warning');
      // Sačuvan fajl se proverava odmah; izmenjen se prvo čuva (čuvanje samo pokrene proveru).
      if (!doc.path || documents.isDirty(doc)) return documents.save(doc);
      return lint.checkWithJavac(doc);
    });

    // --- Pomoć --------------------------------------------------------------------------
    reg('help.checkEnvironment', 'Provera okruženja', async () => {
      panel.show('output');
      panel.appendLine('\n=== Provera okruženja ===', 'system');
      const symbol = { ok: '✔', warn: '⚠', fail: '✖' };
      const kind = { ok: 'success', warn: 'warning', fail: 'error' };
      await VK.smoke.run(app, info, (c) => panel.appendLine(`${symbol[c.status]} ${c.name}${c.detail ? ' — ' + c.detail : ''}`, kind[c.status]));
    });
    reg('app.reload', 'Ponovo učitaj prozor', () => {
      // eslint-disable-next-line no-alert
      if (documents.anyDirty() && !window.confirm('Imate nesačuvane izmene. Ponovo učitati prozor i izgubiti ih?')) return;
      window.location.reload();
    });
    reg('help.shortcuts', 'Prečice i Vim komande', () => {
      panel.show('output');
      panel.appendLine(SHORTCUTS, 'system');
    });

    app.vimRelative = () => relativeNumbers;
  }

  /** Komande postaju i akcije u Monaco paleti (F1) i u meniju desnog klika. */
  function registerEditorActions({ editor }) {
    const contextMenu = { 'run.start': 1, 'run.check': 2, 'file.newClass': 3, 'file.newPackage': 4 };
    for (const command of VK.commands.list()) {
      if (command.palette === false) continue;
      editor.addAction({
        id: `rcode.${command.id}`,
        label: `RCode: ${command.title}`,
        contextMenuGroupId: contextMenu[command.id] ? 'navigation' : undefined,
        contextMenuOrder: contextMenu[command.id],
        keybindings: command.keybindings,
        precondition: command.precondition,
        run: () => VK.commands.execute(command.id),
      });
    }
  }

  function wireButtons({ editor }) {
    const on = (id, commandId) => VK.$(id).addEventListener('click', () => VK.commands.execute(commandId));
    on('act-exam', 'view.exam');
    on('act-explorer', 'view.toggleSidebar');
    on('act-run', 'run.start');
    on('act-problems', 'view.showProblems');
    on('act-presenter', 'view.presenterMode');
    on('act-help', 'help.shortcuts');
    on('explorer-new-file', 'file.new');
    on('explorer-new-class', 'file.newClass');
    on('explorer-new-package', 'file.newPackage');
    on('explorer-open-folder', 'file.openFolder');
    on('output-run', 'run.start');
    on('output-stop', 'run.stop');
    VK.$('explorer-refresh').addEventListener('click', () => VK.app.explorer.refresh());
    VK.$('explorer-collapse').addEventListener('click', () => VK.app.explorer.collapseAll());
    // Klik na "Dobrodošli" ekran vraća fokus editoru (ako je nešto otvoreno)
    VK.$('welcome').addEventListener('click', () => editor.focus());
  }

  /** Prikaz greške pri pokretanju umesto praznog prozora. */
  function showFatal(err) {
    console.error('[RCode] pokretanje nije uspelo:', err);
    const loading = VK.$('loading');
    loading.hidden = false;
    loading.classList.add('error');
    VK.$('loading-text').replaceChildren(
      VK.el('b', { text: 'RCode nije mogao da se pokrene.' }),
      VK.el('pre', { text: VK.errorMessage(err) }),
    );
    const api = window.electronAPI;
    if (api && api.reportSmoke) {
      api.getAppInfo().then((info) => {
        if (info.isSmoke) api.reportSmoke({ checks: [{ name: 'Pokretanje renderera', status: 'fail', detail: VK.errorMessage(err) }] });
      }, () => {});
    }
  }

  const SHORTCUTS = `
=== Prečice ===
  F5 / Shift+F5           pokreni / zaustavi program ili projekat
  Ctrl+S                  sačuvaj (+ provera kompajlerom javac)
  Ctrl+Shift+B            provera kompajlerom (bez pokretanja)
  F1, Ctrl+Shift+P        paleta komandi (sve RCode komande počinju sa "RCode:")
  Ctrl+Shift+E            Explorer        Ctrl+J  donji panel
  Ctrl+Shift+M / U        Problemi / Izlaz
  F8 / Shift+F8           sledeći / prethodni problem u fajlu (Monaco)
  F9                      prezentacijski mod (veliki font + prikaz tastera)
  Ctrl+Space              predlozi u editoru         F12  idi na definiciju
  Ctrl+Shift+I            DevTools

=== Vim (kad je uključen) ===
  i  a  o                 unos pre kursora / posle / u novom redu   Esc  nazad u NORMAL
  h j k l   w b   0 $     kretanje: znak, reč, početak/kraj reda    gg  G  početak/kraj fajla
  dd  yy  p               obriši red, kopiraj red, nalepi           u  Ctrl+R  poništi / ponovi
  ciw  dw  x              promeni reč, obriši reč, obriši znak      .  ponovi poslednju izmenu
  v  V  Ctrl+V            vizuelni mod: znakovi / redovi / blok
  /tekst  n  N            pretraga i sledeći/prethodni pogodak
  :w  :q  :q!  :wq  :x    sačuvaj, zatvori, zatvori bez čuvanja, sačuvaj i zatvori
  :wa  :qa  :e Ime.java   sačuvaj sve, zatvori sve, otvori fajl
  :run   :make   :Ex      pokreni program, provera kompajlerom, Explorer
  Napomena: Vim komande rade samo sa LATINIČNIM rasporedom tastature.
`;
})();

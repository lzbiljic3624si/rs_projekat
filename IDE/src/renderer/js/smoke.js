/**
 * ============================================================================
 *  smoke.js — provere okruženja ("da li sve radi na OVOM računaru?")
 * ============================================================================
 *  Koristi se na dva mesta:
 *   1. npm run smoke  -> rezultat ide main procesu, koji ga ispisuje u terminal
 *   2. meni Pomoć -> Provera okruženja  -> rezultat se ispisuje u panel Izlaz
 *
 *  Svaka provera je mala i nezavisna: ako jedna padne, ostale se i dalje
 *  izvršavaju, pa izveštaj tačno pokazuje KOJI deo ne radi.
 */
(function () {
  'use strict';
  const VK = (window.RCode = window.RCode || {});

  const REQUIRED_API = [
    'getAppInfo', 'openFileDialog', 'openFolderDialog', 'saveFileAs', 'readDirectory', 'readFile', 'writeFile',
    'detectJava', 'checkJava', 'runProgram', 'stopProgram', 'sendStdin', 'closeStdin', 'onRunEvent', 'onMenuCommand',
    'setDirty', 'setVimState', 'reportSmoke',
    'examIdentity', 'examLogin', 'examLogout', 'examRequest', 'examPrepare',
    'examSync', 'examNewSource', 'examPublish', 'examReview', 'examDownload',
    'startTerminal', 'writeTerminal', 'resizeTerminal', 'onTerminalEvent',
    'searchProject', 'createJava',
  ];

  VK.smoke = {
    /**
     * @param {object} app      objekti aplikacije (VK.app)
     * @param {object} info     electronAPI.getAppInfo()
     * @param {(check) => void} [onCheck]  poziva se posle svake provere (za ispis uživo)
     */
    async run(app, info, onCheck = () => {}) {
      const checks = [];
      const add = (name, status, detail) => {
        const check = { name, status, detail: detail || '' };
        checks.push(check);
        onCheck(check);
      };
      const step = async (name, fn) => {
        try {
          const result = await fn();
          if (result && result.status) add(name, result.status, result.detail);
          else add(name, 'ok', result);
        } catch (err) {
          add(name, 'fail', VK.errorMessage(err));
        }
      };
      const example = (name) => VK.joinPath(info.examplesDir, name);

      await step('Preload API (window.electronAPI)', () => {
        const missing = REQUIRED_API.filter((k) => typeof app.api[k] !== 'function');
        if (missing.length) throw new Error(`nedostaju funkcije: ${missing.join(', ')}`);
        return `${REQUIRED_API.length} funkcija dostupno`;
      });

      await step('IPC: main proces odgovara', async () => {
        const i = await app.api.getAppInfo();
        return `Electron ${i.versions.electron}, Chromium ${i.versions.chrome}, Node ${i.versions.node}`;
      });

      if (info.isSmoke && info.demoStudent) await step('Podaci studenta i izbor grupe', () => {
        const panel = VK.$('exam-panel');
        const fields = [...panel.querySelectorAll('input[readonly]')];
        if (panel.hidden || fields.map((field) => field.value).join('|') !== 'Ana|Jovanović|42|2024') {
          throw new Error('Podaci sa studentskog naloga nisu popunjeni.');
        }
        const group = panel.querySelector('.exam-grid:last-child label:last-child select');
        if (group?.value !== '' || group.options.length !== 3) {
          throw new Error('Grupa mora biti ponuđena bez unapred izabrane vrednosti.');
        }
        group.value = '5';
        group.dispatchEvent(new Event('change'));
        if (app.exam.choice.grupaId !== 5) throw new Error('Ručni izbor grupe nije sačuvan.');
      });

      if (info.isSmoke) await step('Ugrađeni terminal', async () => {
        await VK.commands.execute('view.showTerminal');
        if (!app.terminal.running) throw new Error('Pokretanje terminala nije uspelo.');
        let output = '';
        let unsubscribe;
        try {
          await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Terminal nije vratio očekivani izlaz.')), 8000);
            unsubscribe = app.api.onTerminalEvent(({ data, exitCode }) => {
              if (data) output += data;
              if (exitCode !== undefined) {
                clearTimeout(timeout);
                if (output.includes('VIMKOD_PTY_OK') && output.includes(info.examplesDir)) resolve();
                else reject(new Error('Nedostaje izlaz PowerShell ili shell komande.'));
              }
            });
            const command = info.platform === 'win32'
              ? "Write-Output ('VIMKOD' + '_PTY_OK'); (Get-Location).Path"
              : "printf 'VIMKOD%s\\n' '_PTY_OK'; pwd";
            app.api.writeTerminal(command + '\r' + 'exit\r').catch((error) => {
              clearTimeout(timeout);
              reject(error);
            });
          });
          return 'Otvoren interaktivni shell i proveren izlaz komande';
        } finally {
          unsubscribe?.();
          app.panel.show('problems');
        }
      });

      await step('Monaco editor i Java jezik', () => {
        const languages = app.monaco.languages.getLanguages();
        if (!languages.some((l) => l.id === 'java')) throw new Error('Java nije registrovana u Monacu');
        if (!document.querySelector('#editor .monaco-editor')) throw new Error('editor nije iscrtan u #editor');
        return `${languages.length} jezika, Java podržana`;
      });

      await step('Codicon ikonice', async () => {
        await document.fonts.ready;
        return document.fonts.check('16px codicon')
          ? 'font učitan'
          : { status: 'warn', detail: 'font "codicon" nije učitan — ikonice se možda ne vide' };
      });

      await step('monaco-vim (Vim mod)', () => {
        if (!app.MonacoVim || typeof app.MonacoVim.initVimMode !== 'function') throw new Error('MonacoVim.initVimMode ne postoji');
        if (!app.vim.exCommandsDefined) return { status: 'warn', detail: 'Vim radi, ali :w, :q... nisu registrovane (VimMode.Vim.defineEx)' };
        return app.vim.enabled ? `uključen (mod: ${app.vim.mode}), ex komande registrovane` : { status: 'warn', detail: 'Vim je isključen' };
      });

      await step('JS linter -> Monaco markeri', () => {
        const model = app.monaco.editor.createModel('class A {\n  void f() {\n    int x = 5\n  }\n}\n', 'java');
        try {
          const result = window.JavaLinter.lintJava(model.getValue());
          app.monaco.editor.setModelMarkers(
            model,
            'rcode-smoke',
            result.diagnostics.map((d) => ({ ...d, severity: app.monaco.MarkerSeverity.Error })),
          );
          const markers = app.monaco.editor.getModelMarkers({ owner: 'rcode-smoke', resource: model.uri });
          if (markers.length !== 1) throw new Error(`očekivan 1 marker ("nedostaje ;"), dobijeno ${markers.length}`);
          return `greška pronađena i prikazana za ${result.durationMs.toFixed(1)} ms`;
        } finally {
          app.monaco.editor.setModelMarkers(model, 'rcode-smoke', []);
          model.dispose();
        }
      });

      await step('Čitanje fajlova preko IPC-a', async () => {
        const entries = await app.api.readDirectory(info.examplesDir);
        if (!entries.some((e) => e.name === 'Zdravo.java')) throw new Error(`Zdravo.java nije u ${info.examplesDir}`);
        const text = await app.api.readFile(example('Zdravo.java'));
        if (!text.includes('class Zdravo')) throw new Error('sadržaj Zdravo.java nije ispravan');
        return `${entries.length} stavki u folderu primera`;
      });

      const jdk = await app.api.detectJava(true).catch((err) => ({ available: false, reason: VK.errorMessage(err) }));
      if (app.statusbar) app.statusbar.setJavacInfo(jdk);
      add('JDK (javac + java)', jdk.available ? 'ok' : 'warn', jdk.available ? `javac ${jdk.version} — ${jdk.javac}` : jdk.reason);

      if (jdk.available) {
        await step('javac: ispravan fajl', async () => {
          const r = await app.api.checkJava(example('Zdravo.java'));
          if (!r.ok) throw new Error((r.diagnostics[0] && r.diagnostics[0].message) || r.raw || 'neuspeh');
          return `bez grešaka za ${VK.formatDuration(r.durationMs)}`;
        });

        await step('javac: prepoznavanje grešaka (parser)', async () => {
          const r = await app.api.checkJava(example('KompajlerskeGreske.java'));
          const errors = r.diagnostics.filter((d) => d.severity === 'error');
          if (errors.length < 3) {
            throw new Error(`očekivane 3 greške, prepoznato ${errors.length}. Sirov izlaz: ${String(r.raw || '').slice(0, 300)}`);
          }
          if (errors.some((d) => !d.column)) return { status: 'warn', detail: 'neke poruke su bez kolone' };
          return `${errors.length} greške, sa linijom i kolonom`;
        });

        await step('Pokretanje (F5) i srpska slova u izlazu', async () => {
          const out = await runAndCapture(app.api, example('Zdravo.java'));
          if (!out.includes('Đorđe') || !out.includes('čćžšđ')) {
            throw new Error(`izlaz nije ispravan UTF-8: ${JSON.stringify(out.slice(0, 120))}`);
          }
          return 'izlaz sadrži "Đorđe" i "čćžšđ"';
        });
      }

      if (info.isSmoke && info.demoStudent) await step('Ispit: početak, čuvanje, istek i blokada pokretanja', async () => {
        const view = app.exam;
        await app.terminal.open();
        await view.run(() => view.openTask());
        if (!view.work || view.timer.hidden || !view.timer.textContent.startsWith('Do kraja ispita')) {
          throw new Error('Rad ili tajmer se nisu pokrenuli.');
        }
        for (let attempt = 0; (!app.terminal.running || app.terminal.starting) && attempt < 200; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        if (!app.terminal.running || app.terminal.starting) throw new Error('Terminal nije ponovo otvoren za ispit.');
        await new Promise((resolve, reject) => {
          let output = '';
          const done = (error) => {
            clearTimeout(timeout);
            unsubscribe();
            if (error) reject(error); else resolve();
          };
          const timeout = setTimeout(() => done(new Error('Terminal nije otvoren u folderu ispita.')), 8000);
          const unsubscribe = app.api.onTerminalEvent(({ data }) => {
            output += data || '';
            if (output.includes(view.work.directory) && output.includes('RCODE_EXAM_PTY_OK')) done();
          });
          const command = info.platform === 'win32'
            ? "(Get-Location).Path; Write-Output ('RCODE' + '_EXAM_PTY_OK')"
            : "pwd; printf 'RCODE%s\n' '_EXAM_PTY_OK'";
          app.api.writeTerminal(command + '\r').catch(done);
        });
        const doc = app.documents.active;
        doc.model.setValue('class Main { /* izmena pred istek */ }');
        await view.run(() => view.sync(false));
        if (!view.syncLabel.textContent.includes('Serverska kopija potvrđena')) throw new Error('Radna kopija nije potvrđena.');
        if (app.vim.enabled) throw new Error('Vim mora biti isključen na početku ispita.');
        doc.model.setValue('class Main { /* konačna izmena */ }');
        const project = view.work.directory;
        const newPath = await app.api.createJava(project, doc.path, 'rs.ispit.Proba', false);
        const extra = await app.documents.open(newPath);
        extra.model.setValue('package rs.ispit; public class Proba { /* novi fajl */ }');
        const matches = await app.api.searchProject(project, 'Proba', false);
        if (matches.hits[0]?.path !== newPath) throw new Error('Pretraga nije pronašla novi fajl.');
        app.documents.activate(doc);
        const id = view.work.rad.id;
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, view.remaining(view.work.krajTerminaMono))));
        view.tick();
        for (let attempt = 0; view.work && attempt < 200; attempt++) await new Promise((resolve) => setTimeout(resolve, 25));
        const rad = await view.get('/rad/' + id);
        if (rad.status !== 'PREDAT' || !rad.revizijaPredaje || view.work || !view.timer.hidden || !view.isReadOnly(doc.path)) {
          throw new Error('Istek nije zaključio rad i zaustavio tajmer.');
        }
        if (app.terminal.running) throw new Error('Ispitni terminal je ostao otvoren nakon predaje.');
        if (!(await app.api.readFile(doc.path)).includes('konačna izmena')) throw new Error('Poslednja izmena nije sačuvana.');
        const archive = await app.api.examReview(id);
        if (!(await app.api.readFile(VK.joinPath(archive, doc.name))).includes('konačna izmena')) {
          throw new Error('Poslednja izmena nije stigla do predaje.');
        }
        if (!(await app.api.readFile(VK.joinPath(archive, 'rs/ispit/' + extra.name))).includes('novi fajl')) {
          throw new Error('Novi fajl nije stigao do predaje.');
        }
        const blocked = await app.api.runProgram(doc.path).then(() => false, (error) => /samo dok je ispit u toku/.test(error.message));
        if (!blocked) throw new Error('Predati rad se još može pokrenuti.');
        await view.logout();
        if (view.account || !view.body.querySelector('input[type="email"]') || app.documents.docs.includes(doc)) {
          throw new Error('Odjava nije zatvorila rad i prikazala prijavu.');
        }
      });

      return { checks, finishedAt: new Date().toISOString() };
    },
  };

  /** Pokreće program preko IPC-a i vraća ceo stdout. */
  function runAndCapture(api, file, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      const events = [];
      let runId = null;
      let stdout = '';
      const timer = setTimeout(() => finish(new Error('program se nije završio za 30 s')), timeoutMs);
      const unsubscribe = api.onRunEvent((event) => {
        events.push(event);
        consume();
      });
      function finish(err) {
        clearTimeout(timer);
        unsubscribe();
        if (err) reject(err);
        else resolve(stdout);
      }
      function consume() {
        if (runId === null) return;
        while (events.length) {
          const e = events.shift();
          if (e.runId !== runId) continue;
          if (e.type === 'output') stdout += e.segments.filter((s) => s.stream === 'stdout').map((s) => s.text).join('');
          if (e.type === 'compiled' && !e.ok) return finish(new Error('kompajliranje nije uspelo'));
          if (e.type === 'exit') return finish(e.code === 0 ? null : new Error(`izlazni kod ${e.code}`));
        }
        return undefined;
      }
      api.runProgram(file).then((id) => {
        runId = id;
        consume();
      }, finish);
    });
  }
})();

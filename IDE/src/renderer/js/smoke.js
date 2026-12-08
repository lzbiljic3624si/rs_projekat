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
  const VK = (window.VimKod = window.VimKod || {});

  const REQUIRED_API = [
    'getAppInfo', 'openFileDialog', 'openFolderDialog', 'saveFileAs', 'readDirectory', 'readFile', 'writeFile',
    'detectJava', 'checkJava', 'runJava', 'stopJava', 'sendStdin', 'closeStdin', 'onRunEvent', 'onMenuCommand',
    'setDirty', 'setVimState', 'reportSmoke',
    'examIdentity', 'examLogin', 'examLogout', 'examRequest', 'examPrepare',
    'examSync', 'examPublish', 'examReview', 'examDownload',
    'startTerminal', 'writeTerminal', 'resizeTerminal', 'onTerminalEvent',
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
            'vimkod-smoke',
            result.diagnostics.map((d) => ({ ...d, severity: app.monaco.MarkerSeverity.Error })),
          );
          const markers = app.monaco.editor.getModelMarkers({ owner: 'vimkod-smoke', resource: model.uri });
          if (markers.length !== 1) throw new Error(`očekivan 1 marker ("nedostaje ;"), dobijeno ${markers.length}`);
          return `greška pronađena i prikazana za ${result.durationMs.toFixed(1)} ms`;
        } finally {
          app.monaco.editor.setModelMarkers(model, 'vimkod-smoke', []);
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
      api.runJava(file).then((id) => {
        runId = id;
        consume();
      }, finish);
    });
  }
})();

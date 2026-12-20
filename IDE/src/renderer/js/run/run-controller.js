/**
 * ============================================================================
 *  run-controller.js — F5: sačuvaj -> kompajliraj -> pokreni -> prikaži izlaz
 * ============================================================================
 *  Main proces bira i izvršava komande. Rezultat stiže kao niz događaja preko IPC-a:
 *
 *    phase(compile) -> compiled(ok?) -> phase(run) -> output... -> exit
 *
 *  Svaki događaj nosi runId. Ako korisnik dvaput brzo pritisne F5, događaji
 *  starog pokretanja se prepoznaju po starom runId-ju i ignorišu.
 */
(function () {
  'use strict';
  const VK = (window.RCode = window.RCode || {});

  VK.RunController = class RunController extends VK.Emitter {
    constructor({ api, documents, panel, lint, explorer }) {
      super();
      this.api = api;
      this.documents = documents;
      this.panel = panel;
      this.lint = lint;
      this.explorer = explorer;
      this.running = false;
      this.runId = null;
      this.runDoc = null;
      this.pending = null;
      this.saving = false;

      api.onRunEvent((event) => {
        if (this.pending) this.pending.push(event);
        else this._onEvent(event);
      });
      panel.on('stdin', (text) => this.sendInput(text));
      panel.on('stdin-eof', () => {
        if (!this.running) return;
        api.closeStdin();
        panel.appendLine('[EOF — ulaz je zatvoren]', 'system');
      });
    }

    async start(mode = 'run', breakpoints = []) {
      const doc = this.documents.active;
      if (!doc) return VK.toast('Otvorite izvorni fajl koji želite da pokrenete.', 'warning');
      if (this.saving) return undefined;
      // Kompajlira se fajl SA DISKA, pa ga prvo čuvamo (kao većina IDE-a).
      this.saving = true;
      try {
        if (!doc.path) {
          if (!(await this.documents.save(doc))) return undefined;
        }
        const root = this.explorer.root?.path;
        const inRoot = (file) => Boolean(file && root && VK.samePath(file.slice(0, root.length), root) &&
          /[\\/]/.test(file[root.length] || ''));
        const relevant = this.documents.docs.filter((item) => item === doc || (inRoot(doc.path) && inRoot(item.path)));
        for (const item of relevant) if (this.documents.isDirty(item)) await this.documents.save(item);
        if (relevant.some((item) => this.documents.isDirty(item))) {
          return VK.toast('Sačuvajte izmene projekta pre pokretanja.', 'warning');
        }
      } finally {
        this.saving = false;
      }
      this.panel.show('output');
      const label = { run: doc.name, test: 'Testovi projekta', build: 'Kompajliranje projekta', debug: 'Java debugger · ' + doc.name };
      this.panel.appendLine(`\n▶ ${label[mode]}   ${new Date().toLocaleTimeString('sr-Latn-RS')}`, 'system');
      this.runDoc = doc;
      this.runId = null;
      this.mode = mode;
      const pending = [];
      this.pending = pending;
      this._setRunning(true);
      try {
        const id = await this.api.runProgram(doc.path, mode, breakpoints);
        if (this.pending !== pending) return undefined;
        this.pending = null;
        this.runId = id;
        pending.forEach((event) => this._onEvent(event));
      } catch (err) {
        if (this.pending !== pending) return undefined;
        this.pending = null;
        this._setRunning(false);
        this.panel.appendLine(`✖ ${VK.errorMessage(err)}`, 'error');
      }
      return undefined;
    }

    stop() {
      if (this.running) this.api.stopProgram();
    }

    debugCommand(command) {
      if (!this.running || this.mode !== 'debug') return VK.toast('Prvo pokrenite Java debugger.', 'warning');
      this.sendInput(command);
    }

    sendInput(text) {
      if (!this.running) return;
      this.api.sendStdin(`${text}\n`);
      this.panel.append(`${text}\n`, 'stdin'); // "eho" unosa, kao u terminalu
    }

    _onEvent(event) {
      if (event.runId !== this.runId) return;
      const panel = this.panel;

      switch (event.type) {
        case 'phase':
          panel.appendLine(`$ ${event.command}`, 'command');
          break;

        case 'compiled': {
          if (this.runDoc && !this.runDoc.model.isDisposed()) this.lint.applyJavacDiagnostics(event.diagnostics, this.runDoc);
          const errors = event.diagnostics.filter((d) => d.severity === 'error');
          const warnings = event.diagnostics.length - errors.length;
          if (event.ok) {
            const note = warnings ? `  (${warnings} upozorenja — vidi panel Problemi)` : '';
            panel.appendLine(`✔ Kompajlirano za ${VK.formatDuration(event.durationMs)}${note}`, 'success');
          } else {
            panel.appendLine(`✖ Kompajliranje nije uspelo (${errors.length} grešaka):`, 'error');
            for (const d of errors) {
              panel.appendLine(`  ${VK.basename(d.file)}:${d.line}${d.column ? ':' + d.column : ''}  ${d.message.split('\n')[0]}`, 'stderr');
            }
            for (const line of event.other || []) panel.appendLine(`  ${line}`, 'stderr');
            // Parser nije prepoznao nijednu poruku -> prikaži sirov izlaz javac-a.
            if (errors.length === 0 && event.raw) panel.append(event.raw, 'stderr');
          }
          break;
        }

        case 'output':
          for (const segment of event.segments) panel.append(segment.text, segment.stream === 'stderr' ? 'stderr' : 'stdout');
          break;

        case 'notice':
          panel.appendLine(`⚠ ${event.text}`, event.level === 'error' ? 'error' : 'warning');
          break;

        case 'exit': {
          this.runId = null;
          this._setRunning(false);
          if (event.stopped) panel.appendLine('■ Zaustavljeno.', 'system');
          else if (event.phase === 'run' || this.mode === 'build') {
            const ok = event.code === 0;
            const subject = this.mode === 'test' ? 'Testovi' : this.mode === 'build' ? 'Kompajliranje' : 'Izvršavanje';
            panel.appendLine(`■ ${subject} · izlazni kod ${event.code} · ${VK.formatDuration(event.durationMs || 0)}`, ok ? 'success' : 'warning');
          }
          break;
        }

        default:
          break;
      }
    }

    _setRunning(running) {
      this.running = running;
      this.panel.setRunning(running);
      this.emit('state', { running, doc: this.runDoc });
    }
  };
})();

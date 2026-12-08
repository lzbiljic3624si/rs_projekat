/**
 * ============================================================================
 *  run-controller.js — F5: sačuvaj -> kompajliraj -> pokreni -> prikaži izlaz
 * ============================================================================
 *  Renderer samo POKREĆE akciju (electronAPI.runJava) — sav posao (javac, java,
 *  procesi) radi main proces. Rezultat stiže kao niz DOGAĐAJA preko IPC-a:
 *
 *    phase(compile) -> compiled(ok?) -> phase(run) -> output... -> exit
 *
 *  Svaki događaj nosi runId. Ako korisnik dvaput brzo pritisne F5, događaji
 *  starog pokretanja se prepoznaju po starom runId-ju i ignorišu.
 */
(function () {
  'use strict';
  const VK = (window.VimKod = window.VimKod || {});

  VK.RunController = class RunController extends VK.Emitter {
    constructor({ api, documents, panel, lint }) {
      super();
      this.api = api;
      this.documents = documents;
      this.panel = panel;
      this.lint = lint;
      this.running = false;
      this.runId = null;
      this.runDoc = null;
      this._expecting = false;

      api.onRunEvent((event) => this._onEvent(event));
      panel.on('stdin', (text) => this.sendInput(text));
      panel.on('stdin-eof', () => {
        if (!this.running) return;
        api.closeStdin();
        panel.appendLine('[EOF — ulaz je zatvoren]', 'system');
      });
    }

    async start() {
      const doc = this.documents.active;
      if (!doc) return VK.toast('Otvorite Java fajl koji želite da pokrenete.', 'warning');
      if (!this.documents.isJava(doc)) return VK.toast('F5 pokreće samo .java fajlove.', 'warning');
      // Kompajlira se fajl SA DISKA, pa ga prvo čuvamo (kao većina IDE-a).
      if (!doc.path || this.documents.isDirty(doc)) {
        if (!(await this.documents.save(doc))) return undefined;
      }
      this.panel.show('output');
      this.panel.appendLine(`\n▶ ${doc.name}   ${new Date().toLocaleTimeString('sr-Latn-RS')}`, 'system');
      this.runDoc = doc;
      this.runId = null;
      this._expecting = true;
      this._setRunning(true);
      try {
        const id = await this.api.runJava(doc.path);
        if (this.runId === null) this.runId = id;
      } catch (err) {
        this._expecting = false;
        this._setRunning(false);
        this.panel.appendLine(`✖ ${VK.errorMessage(err)}`, 'error');
      }
      return undefined;
    }

    stop() {
      if (this.running) this.api.stopJava();
    }

    sendInput(text) {
      if (!this.running) return;
      this.api.sendStdin(`${text}\n`);
      this.panel.append(`${text}\n`, 'stdin'); // "eho" unosa, kao u terminalu
    }

    _onEvent(event) {
      // Prvi događaj može da stigne pre nego što invoke vrati runId.
      if (this.runId === null && this._expecting) this.runId = event.runId;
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
          this._expecting = false;
          this._setRunning(false);
          if (event.stopped) panel.appendLine('■ Zaustavljeno.', 'system');
          else if (event.phase === 'run') {
            const ok = event.code === 0;
            panel.appendLine(`■ Program je završen (izlazni kod ${event.code}) za ${VK.formatDuration(event.durationMs || 0)}`, ok ? 'success' : 'warning');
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

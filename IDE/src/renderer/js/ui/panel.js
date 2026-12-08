/**
 * ============================================================================
 *  panel.js — donji panel: PROBLEMI (markeri) i IZLAZ (program koji radi)
 * ============================================================================
 *
 *  PROBLEMI: Monaco čuva markere globalno, po modelu. Kad se bilo koji marker
 *  promeni (JS linter ili javac), Monaco javi onDidChangeMarkers, a mi
 *  ponovo iscrtamo listu: monaco.editor.getModelMarkers({ resource: uri }).
 *
 *  IZLAZ: tekst iz programa stiže preko IPC-a u paketima; stderr je crven.
 *  Polje "stdin" šalje red teksta programu (npr. Scanner.nextLine()).
 */
(function () {
  'use strict';
  const VK = (window.VimKod = window.VimKod || {});

  VK.PanelView = class PanelView extends VK.Emitter {
    constructor({ monaco, editor, documents, config }) {
      super();
      this.monaco = monaco;
      this.editor = editor;
      this.documents = documents;
      this.config = config;
      this.workbench = VK.$('workbench');
      this.tabs = { problems: VK.$('panel-tab-problems'), output: VK.$('panel-tab-output'), terminal: VK.$('panel-tab-terminal') };
      this.views = { problems: VK.$('problems-view'), output: VK.$('output-view'), terminal: VK.$('terminal-view') };
      this.badge = VK.$('problems-badge');
      this.log = VK.$('output-log');
      this.stdinInput = VK.$('stdin-input');
      this.eofButton = VK.$('stdin-eof');
      this.stopButton = VK.$('output-stop');
      this.current = 'problems';
      this.counts = { errors: 0, warnings: 0, infos: 0 };
      this._lines = 0;

      this.tabs.problems.addEventListener('click', () => this.show('problems'));
      this.tabs.output.addEventListener('click', () => this.show('output'));
      this.tabs.terminal.addEventListener('click', () => VK.commands.execute('view.showTerminal'));
      VK.$('panel-close').addEventListener('click', () => this.setVisible(false));
      VK.$('output-clear').addEventListener('click', () => this.clearOutput());
      VK.$('stdin-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const text = this.stdinInput.value;
        this.stdinInput.value = '';
        this.emit('stdin', text);
      });
      // Esc u polju za unos vraća fokus u editor (zgodno sa Vim-om).
      this.stdinInput.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this.editor.focus();
      });
      this.eofButton.addEventListener('click', () => this.emit('stdin-eof'));

      // Promena markera bilo kog izvora -> ponovo iscrtaj listu (sa malim kašnjenjem,
      // jer se pri kucanju markeri menjaju više puta u sekundi).
      this.renderProblems = VK.debounce(() => this._renderProblems(), 60);
      monaco.editor.onDidChangeMarkers(() => this.renderProblems());
      documents.on('closed', () => this.renderProblems());
      documents.on('renamed', () => this.renderProblems());
      this._renderProblems();
    }

    get visible() {
      return !this.workbench.classList.contains('panel-hidden');
    }

    setVisible(visible) {
      this.workbench.classList.toggle('panel-hidden', !visible);
      this.emit('visibility', visible);
    }

    toggle() {
      this.setVisible(!this.visible);
    }

    show(which) {
      this.setVisible(true);
      this.current = which;
      for (const key of Object.keys(this.views)) {
        this.tabs[key].classList.toggle('active', key === which);
        this.tabs[key].setAttribute('aria-selected', String(key === which));
        this.views[key].hidden = key !== which;
      }
      if (which === 'output') this.log.scrollTop = this.log.scrollHeight;
    }

    // ---------------------------------------------------------------- PROBLEMI
    _renderProblems() {
      const S = this.monaco.MarkerSeverity;
      const counts = { errors: 0, warnings: 0, infos: 0 };
      const rows = [];
      for (const doc of this.documents.docs) {
        if (doc.model.isDisposed()) continue;
        const markers = this.monaco.editor
          .getModelMarkers({ resource: doc.model.uri })
          .sort((a, b) => b.severity - a.severity || a.startLineNumber - b.startLineNumber || a.startColumn - b.startColumn);
        if (markers.length === 0) continue;
        rows.push(
          VK.el('div', { class: 'problem-file', title: doc.path || doc.name }, [
            VK.icon('file-code', 'sev-info'),
            doc.name,
            VK.el('span', { class: 'count', text: `(${markers.length})` }),
          ]),
        );
        for (const m of markers) {
          const level = m.severity >= S.Error ? 'error' : m.severity >= S.Warning ? 'warning' : 'info';
          counts[level === 'error' ? 'errors' : level === 'warning' ? 'warnings' : 'infos']++;
          const lines = String(m.message).split('\n');
          const hint = lines.find((l) => l.startsWith('→'));
          rows.push(
            VK.el(
              'div',
              { class: 'problem', title: m.message, onclick: () => this._reveal(doc, m) },
              [
                VK.icon(level, `sev-${level}`),
                VK.el('span', { class: 'message' }, [lines[0], hint ? VK.el('span', { class: 'out-system', text: `  ${hint}` }) : null]),
                VK.el('span', {
                  class: `source ${m.source === 'javac' ? 'javac' : ''}`,
                  text: m.code ? `${m.source} · ${typeof m.code === 'string' ? m.code : m.code.value}` : m.source || '',
                }),
                VK.el('span', { class: 'pos', text: `[${m.startLineNumber}:${m.startColumn}]` }),
              ],
            ),
          );
        }
      }
      if (rows.length === 0) {
        rows.push(VK.el('div', { class: 'problems-empty', text: 'Nema problema u otvorenim fajlovima.' }));
      }
      this.views.problems.replaceChildren(...rows);
      this.counts = counts;
      this.badge.textContent = String(counts.errors + counts.warnings + counts.infos);
      this.emit('counts', counts);
    }

    _reveal(doc, marker) {
      this.documents.activate(doc);
      const position = { lineNumber: marker.startLineNumber, column: marker.startColumn };
      this.editor.setPosition(position);
      this.editor.revealPositionInCenter(position);
      this.editor.focus();
    }

    // ------------------------------------------------------------------- IZLAZ
    /** Dodaje tekst u Izlaz. kind: stdout | stderr | stdin | system | command | success | warning | error */
    append(text, kind = 'stdout') {
      if (!text) return;
      const normalized = String(text).replace(/\r\n?/g, '\n'); // Windows prelomi -> \n
      const nearBottom = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 40;
      this.log.append(VK.el('span', { class: `out-${kind}`, text: normalized }));
      this._lines += (normalized.match(/\n/g) || []).length;
      // Ograničen broj linija: najstarije brišemo, da DOM ne naraste do usporavanja.
      while (this._lines > this.config.maxOutputLines && this.log.firstChild) {
        this._lines -= (this.log.firstChild.textContent.match(/\n/g) || []).length;
        this.log.firstChild.remove();
      }
      if (nearBottom || kind !== 'stdout') this.log.scrollTop = this.log.scrollHeight;
    }

    appendLine(text, kind = 'system') {
      this.append(String(text).endsWith('\n') ? text : `${text}\n`, kind);
    }

    clearOutput() {
      this.log.replaceChildren();
      this._lines = 0;
    }

    /** Uključuje polje za unos i dugme Stop dok program radi. */
    setRunning(running) {
      this.stdinInput.disabled = !running;
      this.eofButton.disabled = !running;
      this.stopButton.disabled = !running;
      if (running) this.stdinInput.focus();
    }
  };
})();

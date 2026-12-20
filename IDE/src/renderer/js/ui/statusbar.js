/**
 * ============================================================================
 *  statusbar.js — statusna traka: Vim mod levo, informacije o fajlu desno
 * ============================================================================
 *  Spoj dva sveta: levo je obojena oznaka moda kao u Vim dodacima
 *  airline/lualine, desno "Red, Kol / Razmaci / UTF-8 / LF / Java" kao u VS Code-u.
 */
(function () {
  'use strict';
  const VK = (window.RCode = window.RCode || {});

  const MODE_LABELS = { normal: 'NORMAL', insert: 'INSERT', visual: 'VISUAL', replace: 'REPLACE', off: 'VIM: ISKLJUČEN' };
  const MODE_HINTS = {
    normal: 'NORMAL mod: tasteri su komande. Pritisnite i za kucanje. (klik = isključi Vim)',
    insert: 'INSERT mod: kucanje teksta. Esc = nazad u NORMAL. (klik = isključi Vim)',
    visual: 'VISUAL mod: selekcija. y = kopiraj, d = obriši, Esc = nazad. (klik = isključi Vim)',
    replace: 'REPLACE mod: prepisivanje preko teksta. (klik = isključi Vim)',
    off: 'Vim je isključen — editor radi kao VS Code. Klik = uključi Vim',
  };

  VK.StatusBarView = class StatusBarView {
    constructor({ editor, documents, vim, lint, panel, run, presenter, commands }) {
      this.editor = editor;
      this.documents = documents;
      this.el = {
        vim: VK.$('sb-vim'),
        errors: VK.$('sb-errors'),
        warnings: VK.$('sb-warnings'),
        infos: VK.$('sb-infos'),
        javac: VK.$('sb-javac'),
        run: VK.$('sb-run'),
        runText: VK.$('sb-run-text'),
        position: VK.$('sb-position'),
        indent: VK.$('sb-indent'),
        eol: VK.$('sb-eol'),
        language: VK.$('sb-language'),
        presenter: VK.$('sb-presenter'),
      };
      this.javacInfo = null;

      this.el.vim.addEventListener('click', () => commands.execute('view.toggleVim'));
      VK.$('sb-problems').addEventListener('click', () => commands.execute('view.showProblems'));
      this.el.javac.addEventListener('click', () => commands.execute('help.checkEnvironment'));

      editor.onDidChangeCursorPosition((e) => this._showPosition(e.position));
      editor.onDidChangeModel(() => this._showModelInfo());
      documents.on('activated', () => this._showModelInfo());
      vim.on('mode', ({ mode, subMode }) => this.setVimMode(mode, subMode));
      panel.on('counts', (c) => this.setCounts(c));
      lint.on('javac-start', () => this._setJavacText('javac: provera…', ''));
      lint.on('javac-done', (r) => this._showJavacResult(r));
      run.on('state', ({ running, doc }) => {
        this.el.run.hidden = !running;
        this.el.runText.textContent = running && doc ? `Radi: ${doc.name}` : '';
      });
      presenter.on('changed', (active) => (this.el.presenter.hidden = !active));

      this.setVimMode('off');
      this._showModelInfo();
    }

    setVimMode(mode, subMode) {
      let label = MODE_LABELS[mode] || String(mode).toUpperCase();
      if (mode === 'visual' && subMode === 'linewise') label = 'V-LINE';
      if (mode === 'visual' && subMode === 'blockwise') label = 'V-BLOCK';
      this.el.vim.textContent = label;
      this.el.vim.dataset.mode = MODE_LABELS[mode] ? mode : 'normal';
      this.el.vim.title = MODE_HINTS[mode] || MODE_HINTS.normal;
    }

    setCounts({ errors, warnings, infos }) {
      this.el.errors.textContent = String(errors);
      this.el.warnings.textContent = String(warnings);
      this.el.infos.textContent = String(infos);
    }

    setJavacInfo(info) {
      this.javacInfo = info;
      if (info && info.available) this._setJavacText(`javac ${info.version}`, 'ok', `${info.javac}\n(pronađen preko ${info.source})`);
      else this._setJavacText('JDK nije pronađen', 'missing', (info && info.reason) || '');
    }

    _setJavacText(text, state, title) {
      this.el.javac.textContent = text;
      this.el.javac.className = `sb-item sb-javac ${state || ''}`.trim();
      if (title !== undefined) this.el.javac.title = title;
    }

    _showJavacResult(r) {
      if (r.skipped) return this._setJavacText('javac: preskočeno', '', r.reason);
      if (r.unavailable) return this.setJavacInfo({ available: false, reason: r.reason });
      if (r.error) return this._setJavacText('javac: greška', 'missing', r.error);
      if (r.stale) return this.setJavacInfo(this.javacInfo);
      const summary = r.errors || r.warnings ? `javac: ${r.errors} gr. / ${r.warnings} upoz.` : 'javac: ✓ bez grešaka';
      this._setJavacText(summary, r.errors ? 'missing' : 'ok', `Provera kompajlerom trajala je ${VK.formatDuration(r.durationMs || 0)}`);
    }

    _showPosition(position) {
      this.el.position.textContent = position ? `Red ${position.lineNumber}, Kol ${position.column}` : '';
    }

    _showModelInfo() {
      const model = this.editor.getModel();
      if (!model) {
        for (const key of ['position', 'indent', 'eol', 'language']) this.el[key].textContent = '';
        return;
      }
      const options = model.getOptions();
      this.el.indent.textContent = options.insertSpaces ? `Razmaci: ${options.tabSize}` : `Tab: ${options.tabSize}`;
      this.el.eol.textContent = model.getEOL() === '\r\n' ? 'CRLF' : 'LF';
      const language = model.getLanguageId();
      this.el.language.textContent = language === 'java' ? 'Java' : language;
      this._showPosition(this.editor.getPosition());
    }
  };
})();

/**
 * ============================================================================
 *  vim-controller.js — Vim mod (biblioteka monaco-vim) i Vim ex komande
 * ============================================================================
 *
 *  monaco-vim je port Vim emulacije iz CodeMirror-a. Uključuje se jednim pozivom:
 *
 *    const vim = MonacoVim.initVimMode(editor, cvorZaStatusnuLiniju);
 *    vim.dispose();  // isključivanje
 *
 *  Drugi argument je DOM element u koji monaco-vim piše "--INSERT--" i
 *  komandnu liniju (":w"). Kod nas je to red ispod editora (#vim-cmdline).
 *
 *  EX KOMANDE (:w, :q...) definišemo sami preko Vim.defineEx(ime, prečica, fn)
 *  i povezujemo ih sa registrom komandi — :w poziva ISTU komandu kao Ctrl+S.
 *  "prečica" je najkraći prefiks: defineEx('write', 'w', ...) prihvata :w, :wr... :write
 *
 *  Promenu moda (NORMAL/INSERT/VISUAL) dobijamo događajem 'vim-mode-change' i
 *  prosleđujemo je statusnoj traci (obojena oznaka, kao "airline" u Vim-u).
 */
(function () {
  'use strict';
  const VK = (window.VimKod = window.VimKod || {});

  VK.VimController = class VimController extends VK.Emitter {
    constructor({ editor, MonacoVim, cmdlineNode, commands }) {
      super();
      this.editor = editor;
      this.MonacoVim = MonacoVim;
      this.cmdlineNode = cmdlineNode;
      this.commands = commands;
      this.adapter = null;
      this.mode = 'off';
      // README monaco-vim-a: "CodeMirror.Vim is available as VimMode.Vim"
      this.Vim = MonacoVim && MonacoVim.VimMode ? MonacoVim.VimMode.Vim : null;
      this.exCommandsDefined = this._defineExCommands();
    }

    get enabled() {
      return this.adapter !== null;
    }

    enable() {
      if (this.adapter) return;
      this.adapter = this.MonacoVim.initVimMode(this.editor, this.cmdlineNode);
      this.adapter.on('vim-mode-change', (event) => this._setMode(event && event.mode, event && event.subMode));
      this._setMode('normal');
      this.emit('enabled-changed', true);
    }

    disable() {
      if (!this.adapter) return;
      this.adapter.dispose();
      this.adapter = null;
      this._setMode('off');
      this.emit('enabled-changed', false);
    }

    toggle() {
      if (this.enabled) this.disable();
      else this.enable();
      this.editor.focus();
      return this.enabled;
    }

    _setMode(mode, subMode) {
      this.mode = mode || 'normal';
      this.subMode = subMode || null;
      this.emit('mode', { mode: this.mode, subMode: this.subMode });
    }

    _defineExCommands() {
      const Vim = this.Vim;
      if (!Vim || typeof Vim.defineEx !== 'function') {
        console.warn('[VimKod] monaco-vim nema VimMode.Vim.defineEx — :w, :q... neće raditi.');
        return false;
      }
      const run = (id, arg) => this.commands.execute(id, arg);
      // ":q!" -> ime komande "q", argString "!" (tako ex parser iz CodeMirror Vim-a deli unos)
      const hasBang = (p) => !!p && (/^\s*!/.test(p.argString || '') || /^\w+!/.test(p.input || ''));
      const argument = (p) => ((p && p.argString) || '').replace(/^\s*!?\s*/, '').trim();
      const define = (name, prefix, fn) => Vim.defineEx(name, prefix, (_cm, params) => fn(params || {}));

      define('write', 'w', () => run('file.save'));
      define('wall', 'wa', () => run('file.saveAll'));
      define('quit', 'q', (p) => run('file.close', { force: hasBang(p), fromVim: true }));
      define('qall', 'qa', (p) => run('file.closeAll', { force: hasBang(p) }));
      const writeQuit = async () => {
        if (await run('file.save')) await run('file.close', { fromVim: true });
      };
      define('wq', 'wq', writeQuit);
      define('xit', 'x', writeQuit);
      define('edit', 'e', (p) => run('file.openByName', argument(p))); // :e Ime.java  ili  :e (dijalog)
      define('enew', 'ene', () => run('file.new'));
      define('run', 'run', () => run('run.start')); // naša komanda: pokreni program
      define('make', 'mak', () => run('run.check')); // u Vim-u :make pokreće kompajler
      define('Explore', 'Ex', () => run('view.toggleSidebar')); // kao netrw u Vim-u
      return true;
    }
  };
})();

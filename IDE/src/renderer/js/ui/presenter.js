/**
 * ============================================================================
 *  presenter.js — prezentacijski mod (F9): veći font + prikaz pritisnutih tastera
 * ============================================================================
 *  Na projektoru publika ne vidi koje tastere predavač pritiska — a kod Vim-a
 *  je baš to poenta ("dd", "ciw", ":wq"). Zato u ovom modu u donjem desnom
 *  uglu ispisujemo tastere (kao alati screenkey / KeyCastr).
 *
 *  Slušamo keydown na window-u u CAPTURE fazi (treći argument true), pa
 *  tastere vidimo pre nego što ih Monaco ili Vim "progutaju".
 */
(function () {
  'use strict';
  const VK = (window.VimKod = window.VimKod || {});

  const NAMES = {
    ' ': 'Space', Escape: 'Esc', Enter: '⏎', Backspace: '⌫', Delete: 'Del', Tab: 'Tab',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  };
  const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Dead']);
  const MAX_CHIPS = 5;

  VK.Presenter = class Presenter extends VK.Emitter {
    constructor({ editor, config, overlay }) {
      super();
      this.editor = editor;
      this.config = config;
      this.overlay = overlay;
      this.active = false;
      this._last = null;
      this._onKeyDown = (e) => this._show(e);
    }

    toggle() {
      this.active = !this.active;
      document.body.classList.toggle('presenter', this.active);
      this.editor.updateOptions({ fontSize: this.active ? this.config.editor.presenterFontSize : this.config.editor.fontSize });
      if (this.active) window.addEventListener('keydown', this._onKeyDown, true);
      else {
        window.removeEventListener('keydown', this._onKeyDown, true);
        this.overlay.replaceChildren();
      }
      this.emit('changed', this.active);
      return this.active;
    }

    _describe(e) {
      if (MODIFIERS.has(e.key)) return null;
      const key = NAMES[e.key] || e.key;
      const mods = [];
      // Na srpskom rasporedu AltGr = Ctrl+Alt, a e.key već sadrži pravi znak ({, @, [...]),
      // pa tada modifikatore ne prikazujemo.
      const altGraph = e.getModifierState && e.getModifierState('AltGraph');
      if (!altGraph) {
        if (e.ctrlKey) mods.push('Ctrl');
        if (e.altKey) mods.push('Alt');
        if (e.metaKey) mods.push('Cmd');
      }
      if (e.shiftKey && key.length > 1) mods.push('Shift'); // kod slova Shift se vidi kao veliko slovo
      return { label: [...mods, key].join('+'), simple: mods.length === 0 && key.length === 1 };
    }

    _show(e) {
      const info = this._describe(e);
      if (!info) return;
      const now = Date.now();
      // Uzastopni obični znakovi se spajaju u jedan "čip": d d -> "dd", : w q -> ":wq"
      if (info.simple && this._last && this._last.simple && now - this._last.time < 900 && this._last.node.isConnected) {
        this._last.node.textContent += info.label;
        this._last.time = now;
        this._scheduleFade(this._last);
        return;
      }
      const node = VK.el('div', { class: 'key-chip', text: info.label });
      this.overlay.append(node);
      while (this.overlay.children.length > MAX_CHIPS) this.overlay.firstChild.remove();
      this._last = { node, simple: info.simple, time: now };
      this._scheduleFade(this._last);
    }

    _scheduleFade(chip) {
      clearTimeout(chip.fadeTimer);
      chip.node.classList.remove('fading');
      chip.fadeTimer = setTimeout(() => {
        chip.node.classList.add('fading');
        setTimeout(() => chip.node.remove(), 650);
      }, 1500);
    }
  };
})();

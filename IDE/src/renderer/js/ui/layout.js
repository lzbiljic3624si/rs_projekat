/**
 * ============================================================================
 *  layout.js — prikaz/skrivanje bočne trake i panela, promena veličine mišem
 * ============================================================================
 *  Veličine su CSS promenljive (--sidebar-width, --panel-height). Monaco sam
 *  prati promenu veličine svog kontejnera (opcija automaticLayout: true), pa
 *  ovde ne moramo da pozivamo editor.layout().
 */
(function () {
  'use strict';
  const VK = (window.VimKod = window.VimKod || {});

  VK.Layout = class Layout {
    constructor() {
      this.app = VK.$('app');
      this.workbench = VK.$('workbench');
      this.root = document.documentElement;
      this._makeResizer(VK.$('sidebar-resizer'), (e) => {
        const left = VK.$('sidebar').getBoundingClientRect().left;
        this.root.style.setProperty('--sidebar-width', `${clamp(e.clientX - left, 160, 600)}px`);
      });
      this._makeResizer(VK.$('panel-resizer'), (e) => {
        const rect = this.workbench.getBoundingClientRect();
        this.root.style.setProperty('--panel-height', `${clamp(rect.bottom - e.clientY, 80, rect.height - 160)}px`);
      });
    }

    get sidebarVisible() {
      return !this.app.classList.contains('sidebar-hidden');
    }

    toggleSidebar(force) {
      const visible = typeof force === 'boolean' ? force : !this.sidebarVisible;
      this.app.classList.toggle('sidebar-hidden', !visible);
      VK.$('act-explorer').classList.toggle('active', visible);
      return visible;
    }

    /** Prevlačenje: pointer capture obezbeđuje da pratimo miš i kad izađe iz "ručke". */
    _makeResizer(handle, onMove) {
      handle.addEventListener('pointerdown', (down) => {
        down.preventDefault();
        handle.setPointerCapture(down.pointerId);
        handle.classList.add('dragging');
        const move = (e) => onMove(e);
        const up = () => {
          handle.classList.remove('dragging');
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', up);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
      });
    }
  };

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }
})();

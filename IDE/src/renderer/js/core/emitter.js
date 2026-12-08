/**
 * ============================================================================
 *  emitter.js — minimalni "event emitter" (obrazac Posmatrač / Observer)
 * ============================================================================
 *  Delovi aplikacije ne pozivaju jedni druge direktno, nego objavljuju
 *  događaje: Documents objavi 'saved', a LintManager (koji se pretplatio)
 *  pokrene javac. Tako Documents ne mora ni da zna da linter postoji —
 *  delovi su "labavo povezani" (loose coupling).
 *
 *    const e = new VK.Emitter();
 *    const odjava = e.on('saved', (doc) => ...);
 *    e.emit('saved', doc);
 *    odjava();
 */
(function () {
  'use strict';
  const VK = (window.VimKod = window.VimKod || {});

  VK.Emitter = class Emitter {
    constructor() {
      this._listeners = new Map();
    }

    /** Pretplata; vraća funkciju za odjavu. */
    on(event, listener) {
      if (!this._listeners.has(event)) this._listeners.set(event, new Set());
      this._listeners.get(event).add(listener);
      return () => this._listeners.get(event).delete(listener);
    }

    emit(event, ...args) {
      const listeners = this._listeners.get(event);
      if (!listeners) return;
      for (const listener of [...listeners]) {
        try {
          listener(...args);
        } catch (err) {
          // Greška jednog pretplatnika ne sme da spreči ostale.
          console.error(`[VimKod] greška u obradi događaja '${event}':`, err);
        }
      }
    }
  };
})();

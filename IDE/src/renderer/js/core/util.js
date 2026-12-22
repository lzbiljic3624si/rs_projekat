/**
 * ============================================================================
 *  util.js — male pomoćne funkcije koje koriste svi delovi renderera
 * ============================================================================
 */
(function () {
  'use strict';
  const VK = (window.RCode = window.RCode || {});

  /** document.getElementById, skraćeno. */
  VK.$ = (id) => document.getElementById(id);

  /**
   * Pravi DOM element bez innerHTML-a (innerHTML sa korisničkim tekstom je
   * klasičan izvor XSS propusta — ime fajla "<img onerror=...>.java"!).
   *   VK.el('span', { class: 'x', title: 't', onclick: fn }, ['tekst', drugiElement])
   */
  VK.el = function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : String(value));
    }
    for (const child of [].concat(children)) {
      if (child === null || child === undefined || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  };

  /** Codicon ikonica: VK.icon('play') -> <i class="codicon codicon-play"> */
  VK.icon = (name, extraClass = '') => VK.el('i', { class: `codicon codicon-${name} ${extraClass}`.trim() });

  /**
   * "Debounce": funkcija se izvrši tek kad prestanu pozivi duže od `ms`.
   * Linter tako ne radi na SVAKI pritisak tastera, nego kad korisnik zastane.
   */
  VK.debounce = function debounce(fn, ms) {
    let timer = null;
    const debounced = (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), ms);
    };
    debounced.cancel = () => clearTimeout(timer);
    return debounced;
  };

  /** Ime fajla iz putanje (radi i sa \ i sa /). */
  VK.basename = (p) => (p ? String(p).split(/[\\/]/).pop() : '');
  /** Folder iz putanje. */
  VK.dirname = (p) => {
    const s = String(p || '');
    const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    return i > 0 ? s.slice(0, i) : s;
  };
  /** Spaja folder i ime, sa separatorom koji folder već koristi. */
  VK.joinPath = (dir, name) => {
    const sep = String(dir).includes('\\') ? '\\' : '/';
    return String(dir).replace(/[\\/]+$/, '') + sep + name;
  };
  /** Da li su dve putanje isti fajl? (na Windows-u velika/mala slova nisu bitna) */
  VK.samePath = (a, b) => {
    if (!a || !b) return false;
    const norm = (p) => {
      const s = String(p).replace(/\\/g, '/').replace(/\/+$/, '');
      return VK.platform === 'win32' || VK.platform === 'darwin' ? s.toLowerCase() : s;
    };
    return norm(a) === norm(b);
  };
  /** Da li je fajl u folderu (na bilo kojoj dubini)? */
  VK.isInside = (file, root) => {
    if (!file || !root) return false;
    const prefix = root.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
    return VK.samePath(file.replace(/\\/g, '/').slice(0, prefix.length), prefix);
  };

  /**
   * Poruka greške bez Electron-ovog prefiksa:
   * "Error invoking remote method 'fs:read-file': Error: Pristup odbijen..." -> "Pristup odbijen..."
   */
  VK.errorMessage = (err) =>
    String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (?:[A-Za-z]*Error: )?/, '');

  /** Kratko obaveštenje u donjem desnom uglu (kao "notifications" u VS Code-u). */
  VK.toast = function toast(message, level = 'info', timeoutMs = 4500) {
    const host = VK.$('toasts');
    if (!host) return;
    const node = VK.el('div', { class: `toast ${level}`, role: 'status', text: message });
    host.append(node);
    setTimeout(() => node.remove(), timeoutMs);
  };

  /** Formatira trajanje: 850 -> "850 ms", 2300 -> "2.3 s" */
  VK.formatDuration = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
})();

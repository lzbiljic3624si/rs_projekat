/**
 * ============================================================================
 *  monaco-loader.js — učitavanje Monaco editora i monaco-vim-a
 * ============================================================================
 *
 *  Monaco 0.52 se isporučuje kao AMD paket ("min/vs"): umesto jednog velikog
 *  fajla, loader (vs/loader.js) po potrebi učitava module preko <script> tagova.
 *  Zato ovde NE pišemo import, nego:
 *
 *    require.config({ paths: { vs: '.../monaco-editor/min/vs' } })
 *    require(['vs/editor/editor.main'], () => { ...window.monaco je spreman... })
 *
 *  ZAŠTO baš verzija 0.52.2 (zakucana u package.json)?
 *    Od 0.53 je AMD varijanta zastarela, a monaco-vim (AMD build) koristi
 *    interni Monaco modul 'vs/editor/common/commands/shiftCommand', koji
 *    novije verzije više ne izlažu. Novija rešenja koriste ESM + bundler
 *    (Vite) — vidi README, odeljak "Moguća poboljšanja".
 *
 *  ZAŠTO JEDAN PA DRUGI (a ne oba odjednom)?
 *    monaco-vim traži 'shiftCommand', koji je definisan UNUTAR editor.main.js.
 *    Ako bi se monaco-vim učitao pre editor.main-a, loader bi pokušao da
 *    pronađe zaseban fajl shiftCommand.js — koji ne postoji. Zato: prvo
 *    Monaco, pa tek onda monaco-vim.
 *
 *  ZAŠTO RADI U ELECTRON-U?
 *    U starim Electron primerima (nodeIntegration: true) globalni require je
 *    bio Node-ov i "sudarao" se sa AMD require-om. Sa sandbox-om i
 *    contextIsolation stranica nema Node, pa je require samo Monaco-ov.
 */
(function () {
  'use strict';
  const VK = (window.VimKod = window.VimKod || {});

  /** @returns {Promise<{ monaco: object, MonacoVim: object }>} */
  VK.loadMonaco = function loadMonaco() {
    return new Promise((resolve, reject) => {
      const amdRequire = window.require;
      if (typeof amdRequire !== 'function' || typeof amdRequire.config !== 'function') {
        reject(
          new Error(
            'Monaco loader (node_modules/monaco-editor/min/vs/loader.js) nije pronađen.\n' +
              'Pokrenite "npm install" u folderu projekta, pa ponovo pokrenite aplikaciju.',
          ),
        );
        return;
      }

      // Apsolutne file:// adrese, izračunate u odnosu na index.html (src/renderer/).
      const nodeModules = new URL('../../node_modules/', document.baseURI);
      amdRequire.config({
        paths: {
          vs: new URL('monaco-editor/min/vs', nodeModules).href,
          'monaco-vim': new URL('monaco-vim/dist/monaco-vim', nodeModules).href,
        },
      });

      const fail = (what) => (err) =>
        reject(new Error(`${what} nije učitan: ${(err && err.message) || err}\n(Da li je "npm install" uspešno završen?)`));

      amdRequire(
        ['vs/editor/editor.main'],
        () => {
          amdRequire(
            ['monaco-vim'],
            (MonacoVim) => resolve({ monaco: window.monaco, MonacoVim }),
            fail('monaco-vim'),
          );
        },
        fail('Monaco editor'),
      );
    });
  };
})();

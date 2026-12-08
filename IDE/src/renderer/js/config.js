/**
 * ============================================================================
 *  config.js — podešavanja i "prekidači" (feature flags)
 * ============================================================================
 *  Ako na času neki deo zakaže, isključite ga ovde (false) i ponovo učitajte
 *  prozor (meni Pomoć → Ponovo učitaj prozor). Ostatak aplikacije radi dalje.
 *  Isto tako je zgodno za demonstraciju: "evo kako izgleda BEZ lintera".
 */
(function () {
  'use strict';
  const VK = (window.VimKod = window.VimKod || {});

  VK.config = Object.freeze({
    /** Da li je Vim mod uključen pri pokretanju (uvek može da se uključi/isključi). */
    vimEnabledByDefault: true,
    /** Trenutna JS pravila dok se kuca (src/renderer/js/lint/java-linter.js). */
    jsLint: true,
    /** Pravila JS lintera koja se preskaču, npr. ['style/braces', 'style/naming'] (spisak u README.md). */
    disabledLintRules: [],
    /** Provera pravim kompajlerom (javac) posle svakog čuvanja (:w / Ctrl+S). */
    javacOnSave: true,
    /** Koliko ms posle poslednjeg pritiska tastera se pokreće JS linter. */
    lintDebounceMs: 250,
    /** Fajl iz foldera examples/ koji se otvara pri pokretanju (null = nijedan). */
    openOnStartup: 'Zdravo.java',
    /** Najviše linija u panelu Izlaz (starije se brišu, da UI ostane brz). */
    maxOutputLines: 5000,
    editor: {
      fontSize: 15,
      presenterFontSize: 22,
      tabSize: 4,
      minimap: true,
      /** Vertikalna linija na 120. koloni (isto kao pravilo style/line-length). */
      ruler: 120,
    },
  });
})();

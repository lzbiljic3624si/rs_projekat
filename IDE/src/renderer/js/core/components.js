/**
 * ============================================================================
 *  components.js — ubacuje HTML komponente (components/*.html) u index.html
 * ============================================================================
 *  <div data-component="panel"></div>  ->  sadržaj fajla components/panel.html
 *
 *  Mora da se završi PRE pravljenja modula, jer oni traže elemente po id-ju.
 */
(function () {
  'use strict';
  const VK = (window.RCode = window.RCode || {});

  VK.loadComponents = () =>
    Promise.all(
      [...document.querySelectorAll('[data-component]')].map(async (slot) => {
        const file = `components/${slot.dataset.component}.html`;
        try {
          const response = await fetch(file);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          // Bezbedno: naš statički fajl, nikad korisnički tekst (vidi VK.el u util.js).
          slot.outerHTML = await response.text();
        } catch (err) {
          throw new Error(`Komponenta ${file} nije učitana: ${VK.errorMessage(err)}`);
        }
      }),
    );
})();

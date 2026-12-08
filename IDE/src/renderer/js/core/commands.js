/**
 * ============================================================================
 *  commands.js — registar komandi (obrazac Komanda / Command)
 * ============================================================================
 *  Svaka akcija u aplikaciji ima ID ('file.save', 'run.start'...) i jednu
 *  funkciju koja je izvršava. Ista komanda se zatim poziva odasvud:
 *
 *    meni (main proces šalje ID)  ─┐
 *    paleta komandi (F1)          ─┼─>  VK.commands.execute('file.save')
 *    Vim (:w)                     ─┤
 *    dugme u interfejsu           ─┘
 *
 *  Prednost: logika je na JEDNOM mestu, a novi način pozivanja (npr. prečica)
 *  ne zahteva menjanje same akcije.
 */
(function () {
  'use strict';
  const VK = (window.VimKod = window.VimKod || {});

  const registry = new Map();

  VK.commands = {
    /**
     * @param {string} id
     * @param {{ title: string, run: Function, palette?: boolean }} command
     *        palette: false = ne prikazuj u paleti komandi (F1)
     */
    register(id, command) {
      if (registry.has(id)) console.warn(`[VimKod] komanda '${id}' je već registrovana — zamenjujem je.`);
      registry.set(id, { id, palette: true, ...command });
    },

    has: (id) => registry.has(id),

    list: () => [...registry.values()],

    /** Izvršava komandu; greške prikazuje korisniku umesto da "nestanu" u konzoli. */
    async execute(id, ...args) {
      const command = registry.get(id);
      if (!command) {
        console.warn(`[VimKod] nepoznata komanda: ${id}`);
        return undefined;
      }
      try {
        return await command.run(...args);
      } catch (err) {
        console.error(`[VimKod] komanda '${id}' nije uspela:`, err);
        VK.toast(`${command.title}: ${VK.errorMessage(err)}`, 'error');
        return undefined;
      }
    },
  };
})();

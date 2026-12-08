/**
 * ============================================================================
 *  tabs.js — red sa tabovima otvorenih fajlova
 * ============================================================================
 *  "Pogled" (view) koji samo PRIKAZUJE stanje iz Documents i reaguje na
 *  događaje — ne čuva svoje podatke (jedan izvor istine = Documents).
 */
(function () {
  'use strict';
  const VK = (window.VimKod = window.VimKod || {});

  VK.TabsView = class TabsView {
    constructor({ container, documents, commands }) {
      this.container = container;
      this.documents = documents;
      this.commands = commands;
      for (const event of ['opened', 'activated', 'closed', 'dirty-changed', 'renamed']) {
        documents.on(event, () => this.render());
      }
      this.render();
    }

    render() {
      const { docs, active } = this.documents;
      this.container.replaceChildren(
        ...docs.map((doc) => {
          const isJava = /\.java$/i.test(doc.name);
          const tab = VK.el(
            'div',
            {
              class: `tab${doc === active ? ' active' : ''}${this.documents.isDirty(doc) ? ' dirty' : ''}`,
              role: 'tab',
              title: doc.path || `${doc.name} (nije sačuvan)`,
              onclick: () => this.documents.activate(doc),
              // srednji taster miša zatvara tab (kao u pregledaču)
              onauxclick: (e) => {
                if (e.button === 1) this.commands.execute('file.close', { doc });
              },
            },
            [
              VK.icon(isJava ? 'file-code' : 'file', 'tab-icon'),
              VK.el('span', { class: 'tab-label', text: doc.name }),
              VK.el(
                'span',
                {
                  class: 'tab-close',
                  title: 'Zatvori (:q)',
                  onclick: (e) => {
                    e.stopPropagation();
                    this.commands.execute('file.close', { doc });
                  },
                },
                [VK.icon('close')],
              ),
            ],
          );
          return tab;
        }),
      );
      const activeTab = this.container.querySelector('.tab.active');
      if (activeTab) activeTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };
})();

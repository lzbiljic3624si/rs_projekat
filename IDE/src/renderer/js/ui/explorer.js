/**
 * ============================================================================
 *  explorer.js — stablo fajlova (levo)
 * ============================================================================
 *  Sadržaj foldera učitava se "lenjo" (lazy): tek kad korisnik otvori folder,
 *  šaljemo IPC zahtev main procesu (electronAPI.readDirectory). Renderer sam
 *  ne može da čita disk — tako je i bezbednije (vidi src/main/workspace.js).
 */
(function () {
  'use strict';
  const VK = (window.RCode = window.RCode || {});

  VK.ExplorerView = class ExplorerView extends VK.Emitter {
    constructor({ treeContainer, rootLabel, api, documents }) {
      super();
      this.tree = treeContainer;
      this.rootLabel = rootLabel;
      this.api = api;
      this.documents = documents;
      this.root = null; // { path, name, type:'directory', expanded, children }
      for (const event of ['activated', 'dirty-changed', 'renamed', 'closed']) documents.on(event, () => this.render());
    }

    /** Postavlja koren stabla (npr. posle "Otvori folder"). */
    async setRoot(dirPath, name) {
      this.root = { path: dirPath, name: name || VK.basename(dirPath), type: 'directory', expanded: true, children: null };
      this.emit('root-changed');
      await this._load(this.root);
      this.render();
    }

    async refresh() {
      if (!this.root) return;
      const reload = async (node) => {
        if (node.type !== 'directory' || !node.expanded) return;
        const previous = new Map((node.children || []).map((c) => [c.path, c]));
        await this._load(node);
        for (const child of node.children || []) {
          const old = previous.get(child.path);
          if (old && old.expanded) {
            child.expanded = true;
            await reload(child);
          }
        }
      };
      await reload(this.root);
      this.render();
    }

    collapseAll() {
      const walk = (node) => {
        for (const child of node.children || []) {
          child.expanded = false;
          walk(child);
        }
      };
      if (this.root) walk(this.root);
      this.render();
    }

    /** Traži fajl po imenu u već učitanom delu stabla (za :e Ime.java). */
    findFile(name) {
      const stack = this.root ? [this.root] : [];
      while (stack.length) {
        const node = stack.pop();
        if (node.type === 'file' && node.name.toLowerCase() === name.toLowerCase()) return node.path;
        stack.push(...(node.children || []));
      }
      return null;
    }

    async _load(node) {
      try {
        const entries = await this.api.readDirectory(node.path);
        node.children = entries.map((e) => ({ ...e, expanded: false, children: null }));
        node.error = null;
      } catch (err) {
        node.children = [];
        node.error = VK.errorMessage(err);
      }
    }

    async _toggle(node) {
      node.expanded = !node.expanded;
      if (node.expanded && !node.children) await this._load(node);
      this.render();
    }

    render() {
      if (!this.root) {
        this.rootLabel.textContent = '';
        this.tree.replaceChildren(VK.el('div', { class: 'tree-message', text: 'Nijedan folder nije otvoren.' }));
        return;
      }
      this.rootLabel.textContent = this.root.name;
      this.rootLabel.title = this.root.path;
      const rows = [];
      const activePath = this.documents.active && this.documents.active.path;
      const walk = (node, depth) => {
        for (const child of node.children || []) {
          rows.push(this._row(child, depth, activePath));
          if (child.type === 'directory' && child.expanded) walk(child, depth + 1);
        }
        if (node.error) rows.push(VK.el('div', { class: 'tree-message', text: node.error }));
      };
      walk(this.root, 0);
      if (rows.length === 0) rows.push(VK.el('div', { class: 'tree-message', text: 'Folder je prazan.' }));
      this.tree.replaceChildren(...rows);
    }

    _row(node, depth, activePath) {
      const isDir = node.type === 'directory';
      const isJava = /\.java$/i.test(node.name);
      const openDoc = !isDir && this.documents.find(node.path);
      const classes = ['tree-row'];
      if (!isDir && activePath && VK.samePath(activePath, node.path)) classes.push('active');
      if (openDoc && this.documents.isDirty(openDoc)) classes.push('dirty');
      return VK.el(
        'div',
        {
          class: classes.join(' '),
          role: 'treeitem',
          title: node.path,
          style: `padding-left:${8 + depth * 14}px`,
          onclick: () => (isDir ? this._toggle(node) : this._open(node.path)),
        },
        [
          VK.el('span', { class: 'twistie' }, isDir ? [VK.icon(node.expanded ? 'chevron-down' : 'chevron-right')] : []),
          VK.icon(isDir ? (node.expanded ? 'folder-opened' : 'folder') : isJava ? 'file-code' : 'file', `kind ${isDir ? 'folder' : isJava ? 'java' : 'file'}`),
          VK.el('span', { class: 'name', text: node.name }),
        ],
      );
    }

    async _open(filePath) {
      try {
        await this.documents.open(filePath);
      } catch (err) {
        VK.toast(`Fajl nije otvoren: ${VK.errorMessage(err)}`, 'error');
      }
    }
  };
})();

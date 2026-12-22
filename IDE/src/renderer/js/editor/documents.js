/**
 * ============================================================================
 *  documents.js — otvoreni fajlovi (modeli) i njihovo čuvanje
 * ============================================================================
 *
 *  KLJUČNA MONACO IDEJA: MODEL ≠ EDITOR
 *    - MODEL (ITextModel) je sadržaj jednog fajla: tekst, jezik, istorija
 *      izmena (undo), markeri grešaka.
 *    - EDITOR je "prozor" koji u jednom trenutku prikazuje JEDAN model.
 *  Za tabove zato imamo JEDAN editor i po jedan model za svaki otvoren fajl;
 *  promena taba = editor.setModel(drugiModel). Pozicija kursora i skrol se
 *  pamte posebno (saveViewState / restoreViewState), jer pripadaju editoru.
 *
 *  "NESAČUVAN" FAJL (dirty)
 *    Pamtimo model.getAlternativeVersionId() u trenutku čuvanja. Taj broj se
 *    menja sa svakom izmenom, ali se VRAĆA na staru vrednost kad korisnik
 *    poništi (undo) sve izmene — tada fajl ponovo nije "prljav", kao u VS Code-u.
 *
 *  Događaji (Emitter): opened, activated, changed, dirty-changed, saved,
 *  renamed, closed.
 */
(function () {
  'use strict';
  const VK = (window.RCode = window.RCode || {});

  const NEW_FILE_TEMPLATE = [
    'public class Main {',
    '',
    '    public static void main(String[] args) {',
    '        System.out.println("Zdravo!");',
    '    }',
    '}',
    '',
  ].join('\n');

  // Otvara, menja i cuva fajlove projekta u Monaco editoru.
  VK.Documents = class Documents extends VK.Emitter {
    constructor({ monaco, editor, api }) {
      super();
      this.monaco = monaco;
      this.editor = editor;
      this.api = api;
      /** @type {Array<{id:number, path:string|null, name:string, model:object, savedVersionId:number, viewState:object|null}>} */
      this.docs = [];
      this.active = null;
      this._nextId = 1;
      this._untitledCounter = 0;
    }

    find(filePath) {
      return this.docs.find((d) => d.path && VK.samePath(d.path, filePath)) || null;
    }

    isDirty(doc) {
      return !!doc && !doc.model.isDisposed() && doc.model.getAlternativeVersionId() !== doc.savedVersionId;
    }

    anyDirty() {
      return this.docs.some((d) => this.isDirty(d));
    }

    isJava(doc) {
      return !!doc && !doc.model.isDisposed() && doc.model.getLanguageId() === 'java';
    }

    /** Otvara fajl sa diska (ili samo aktivira tab ako je već otvoren). */
    async open(filePath) {
      const existing = this.find(filePath);
      if (existing) {
        this.activate(existing);
        return existing;
      }
      const content = await this.api.readFile(filePath);
      return this.openWithContent(filePath, content);
    }

    /** Otvara fajl čiji je sadržaj već pročitan (npr. iz dijaloga "Otvori fajl"). */
    openWithContent(filePath, content) {
      const existing = this.find(filePath);
      if (existing) {
        this.activate(existing);
        return existing;
      }
      const uri = this.monaco.Uri.file(filePath);
      const stale = this.monaco.editor.getModel(uri);
      if (stale) stale.dispose();
      // Jezik ne navodimo: Monaco ga zaključuje iz ekstenzije u URI-ju (.java -> java).
      const doc = this._create({ path: filePath, name: VK.basename(filePath), content, language: undefined, uri });
      this.activate(doc);
      return doc;
    }

    /** Novi, još nesačuvan Java fajl (čuva se kroz "Sačuvaj kao"). */
    newUntitled(content = NEW_FILE_TEMPLATE) {
      const name = `Bez-imena-${++this._untitledCounter}.java`;
      const uri = this.monaco.Uri.parse(`inmemory://rcode/${name}`);
      const doc = this._create({ path: null, name, content, language: 'java', uri });
      this.activate(doc);
      return doc;
    }

    openLibrarySource(uri, content) {
      const existing = this.docs.find((doc) => doc.model.uri.toString() === uri.toString());
      const name = VK.basename(uri.path).replace(/\.class$/i, '.java');
      const doc = existing || this._create({ path: null, name, content, language: 'java', uri });
      doc.readOnly = true;
      this.activate(doc);
      return doc;
    }

    _create({ path, name, content, language, uri }) {
      const model = this.monaco.editor.createModel(content, language, uri);
      const doc = {
        id: this._nextId++,
        path,
        name,
        model,
        savedVersionId: model.getAlternativeVersionId(),
        viewState: null,
        wasDirty: false,
      };
      doc.contentListener = model.onDidChangeContent(() => {
        const dirty = this.isDirty(doc);
        if (dirty !== doc.wasDirty) {
          doc.wasDirty = dirty;
          this.emit('dirty-changed', doc);
        }
        this.emit('changed', doc);
      });
      this.docs.push(doc);
      this.emit('opened', doc);
      return doc;
    }

    /** Prikazuje dokument u editoru (promena taba). */
    activate(doc) {
      if (!doc) return;
      if (doc !== this.active) {
        if (this.active && !this.active.model.isDisposed()) this.active.viewState = this.editor.saveViewState();
        this.active = doc;
        this.editor.setModel(doc.model);
        if (doc.viewState) this.editor.restoreViewState(doc.viewState);
        this.emit('activated', doc);
      }
      this.editor.focus();
    }

    /** Čuva dokument; nesačuvan (bez putanje) ide kroz dijalog "Sačuvaj kao". */
    async save(doc = this.active, { silent = false } = {}) {
      if (!doc || doc.readOnly) return false;
      if (!doc.path) return this.saveAs(doc);
      const version = doc.model.getAlternativeVersionId();
      await this.api.writeFile(doc.path, doc.model.getValue());
      if (!doc.model.isDisposed()) this._markSaved(doc, version, silent);
      return true;
    }

    async saveAs(doc = this.active) {
      if (!doc || doc.readOnly) return false;
      const version = doc.model.getAlternativeVersionId();
      const filePath = await this.api.saveFileAs(suggestFileName(doc), doc.model.getValue());
      if (!filePath || doc.model.isDisposed()) return false; // korisnik je odustao
      doc.path = filePath;
      doc.name = VK.basename(filePath);
      const extension = /\.[^.]+$/.exec(doc.name)?.[0].toLowerCase();
      const language = this.monaco.languages.getLanguages().find((item) => item.extensions?.includes(extension));
      this.monaco.editor.setModelLanguage(doc.model, language?.id || 'plaintext');
      this._markSaved(doc, version);
      this.emit('renamed', doc);
      return true;
    }

    /** :wa — čuva sve izmenjene fajlove. Vraća broj sačuvanih. */
    async saveAll() {
      let saved = 0;
      for (const doc of [...this.docs]) {
        if (this.isDirty(doc) && (await this.save(doc))) saved++;
      }
      return saved;
    }

    _markSaved(doc, version, silent = false) {
      doc.savedVersionId = version;
      doc.wasDirty = this.isDirty(doc);
      this.emit('dirty-changed', doc);
      this.emit('saved', doc, { silent });
    }

    /**
     * Zatvara tab. Fajl sa nesačuvanim izmenama se NE zatvara (vraća false),
     * osim uz force — isto kao Vim (:q odbija, :q! odbacuje izmene).
     */
    close(doc = this.active, { force = false } = {}) {
      if (!doc) return true;
      if (this.isDirty(doc) && !force) return false;
      const index = this.docs.indexOf(doc);
      if (index === -1) return true;
      this.docs.splice(index, 1);
      if (this.active === doc) {
        this.active = null;
        const next = this.docs[Math.min(index, this.docs.length - 1)];
        if (next) {
          this.activate(next);
        } else {
          this.editor.setModel(null);
          this.emit('activated', null);
        }
      }
      // 'closed' šaljemo PRE dispose(), da bi pretplatnici (npr. linter) stigli
      // da očiste markere dok model još postoji.
      this.emit('closed', doc);
      doc.contentListener.dispose();
      doc.model.dispose();
      return true;
    }

    /** Zatvara tabove van foldera. Vraća one koji ostaju zbog nesačuvanih izmena. */
    closeOutside(root) {
      return [...this.docs].filter((doc) => !VK.isInside(doc.path, root) && !this.close(doc));
    }
  };

  /** Javna klasa mora da se zove kao fajl, pa predlažemo ime po klasi iz koda. */
  function suggestFileName(doc) {
    const m = /\bpublic\s+(?:final\s+|abstract\s+)*(?:class|interface|enum|record)\s+([\p{L}_$][\p{L}\p{N}_$]*)/u.exec(
      doc.model.getValue(),
    );
    return m ? `${m[1]}.java` : doc.name;
  }
})();

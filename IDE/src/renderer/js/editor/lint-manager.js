/**
 * ============================================================================
 *  lint-manager.js — dijagnostike iz DVA izvora -> Monaco "markeri"
 * ============================================================================
 *
 *  Monaco prikazuje greške kao MARKERE: talasasta podvlaka u kodu, oznaka u
 *  minimapi, poruka na hover. Markere postavljamo sa:
 *
 *    monaco.editor.setModelMarkers(model, VLASNIK, [{ severity, message,
 *                                   startLineNumber, startColumn, endLineNumber, endColumn }])
 *
 *  VLASNIK (owner) je bitan: svaki izvor ima svoj skup markera, pa ih
 *  možemo menjati nezavisno — JS linter na svaki pritisak tastera, javac
 *  samo kad se fajl sačuva.
 *
 *    izvor 1: 'rcode-lint'  JS linter u rendereru   — trenutno, dok kucate
 *    izvor 2: 'javac'        pravi kompajler (main)  — na :w / Ctrl+S
 *
 *  javac markeri važe za SAČUVANU verziju fajla. Čim korisnik promeni tekst,
 *  pozicije više ne odgovaraju, pa ih brišemo (vratiće se na sledeće :w).
 */
(function () {
  'use strict';
  const VK = (window.RCode = window.RCode || {});

  VK.LintManager = class LintManager extends VK.Emitter {
    constructor({ monaco, documents, api, config }) {
      super();
      this.monaco = monaco;
      this.documents = documents;
      this.api = api;
      this.config = config;
      this.JS_OWNER = 'rcode-lint';
      this.JAVAC_OWNER = 'javac';
      this._requestCounter = 0;

      const S = monaco.MarkerSeverity;
      this.severity = { error: S.Error, warning: S.Warning, info: S.Info };

      documents.on('opened', (doc) => this._attach(doc));
      documents.on('renamed', (doc) => this.lintNow(doc)); // novo ime fajla -> pravilo "javna klasa"
      documents.on('saved', (doc, { silent } = {}) => {
        if (!silent && this.config.javacOnSave) this.checkWithJavac(doc);
      });
      documents.on('closed', (doc) => {
        if (doc.lintDebounced) doc.lintDebounced.cancel();
        if (doc.lintListener) doc.lintListener.dispose();
        this.monaco.editor.setModelMarkers(doc.model, this.JS_OWNER, []);
        this.monaco.editor.setModelMarkers(doc.model, this.JAVAC_OWNER, []);
      });
    }

    _attach(doc) {
      if (!this.documents.isJava(doc)) return;
      doc.lintDebounced = VK.debounce(() => this.lintNow(doc), this.config.lintDebounceMs);
      doc.lintListener = doc.model.onDidChangeContent(() => {
        this.monaco.editor.setModelMarkers(doc.model, this.JAVAC_OWNER, []);
        doc.lintDebounced();
      });
      this.lintNow(doc);
    }

    /** Pokreće JS linter odmah (bez čekanja). */
    lintNow(doc) {
      if (!this.config.jsLint || !this.documents.isJava(doc)) return null;
      const result = window.JavaLinter.lintJava(doc.model.getValue(), {
        fileName: doc.path ? VK.basename(doc.path) : null,
        disabledRules: this.config.disabledLintRules,
      });
      const markers = result.diagnostics.map((d) => ({
        severity: this.severity[d.severity],
        message: d.message,
        source: 'JS linter',
        code: d.ruleId,
        startLineNumber: d.startLineNumber,
        startColumn: d.startColumn,
        endLineNumber: d.endLineNumber,
        endColumn: d.endColumn,
        tags: d.tags,
      }));
      this.monaco.editor.setModelMarkers(doc.model, this.JS_OWNER, markers);
      this.emit('linted', { doc, count: markers.length, durationMs: result.durationMs });
      return result;
    }

    /**
     * Provera pravim kompajlerom (preko IPC-a u main procesu).
     * Vraća rezultat iz main procesa ili null ako provera nije urađena.
     */
    async checkWithJavac(doc) {
      if (!doc || !doc.path || !this.documents.isJava(doc)) return null;
      const requestId = ++this._requestCounter;
      doc.javacRequest = requestId;
      const versionAtSave = doc.model.getAlternativeVersionId();
      this.emit('javac-start', { doc });

      let result;
      try {
        result = await this.api.checkJava(doc.path);
      } catch (err) {
        this.emit('javac-done', { doc, error: VK.errorMessage(err) });
        return null;
      }
      // Zastareo odgovor: fajl je zatvoren, ili je u međuvremenu pokrenuta nova provera.
      if (doc.model.isDisposed() || doc.javacRequest !== requestId) return null;
      if (result.skipped) {
        this.emit('javac-done', { doc, skipped: true, reason: result.reason });
        return result;
      }
      if (!result.available) {
        this.emit('javac-done', { doc, unavailable: true, reason: result.reason });
        return result;
      }
      // Korisnik je kucao dok je javac radio: pozicije više ne važe.
      if (doc.model.getAlternativeVersionId() !== versionAtSave) {
        this.emit('javac-done', { doc, stale: true });
        return result;
      }
      this.applyJavacDiagnostics(result.diagnostics, doc);
      this.emit('javac-done', {
        doc,
        ok: result.ok,
        errors: result.diagnostics.filter((d) => d.severity === 'error').length,
        warnings: result.diagnostics.filter((d) => d.severity === 'warning').length,
        durationMs: result.durationMs,
        other: result.other,
        raw: result.raw,
      });
      return result;
    }

    /**
     * Postavlja javac markere. javac prijavljuje i greške u DRUGIM fajlovima
     * (npr. klasa iz istog paketa), pa ih delimo po fajlovima koji su otvoreni.
     */
    applyJavacDiagnostics(diagnostics, primaryDoc) {
      const byDoc = new Map();
      if (primaryDoc) byDoc.set(primaryDoc, []);
      for (const d of diagnostics) {
        const doc = d.file ? this.documents.find(d.file) : primaryDoc;
        if (!doc) continue;
        if (!byDoc.has(doc)) byDoc.set(doc, []);
        byDoc.get(doc).push(d);
      }
      for (const [doc, list] of byDoc) {
        if (doc.model.isDisposed()) continue;
        this.monaco.editor.setModelMarkers(doc.model, this.JAVAC_OWNER, list.map((d) => this._javacMarker(doc.model, d)));
      }
    }

    /** javac daje liniju i kolonu (kareta ^); opseg za podvlačenje računamo iz modela. */
    _javacMarker(model, d) {
      const line = Math.min(Math.max(1, d.line || 1), model.getLineCount());
      const maxColumn = model.getLineMaxColumn(line);
      let startColumn;
      let endColumn;
      if (!d.column) {
        // Bez kolone: podvlačimo ceo red (bez uvlačenja).
        startColumn = model.getLineFirstNonWhitespaceColumn(line) || 1;
        endColumn = maxColumn;
      } else if (d.column >= maxColumn) {
        // Npr. "';' expected": kareta stoji POSLE poslednjeg znaka -> podvlačimo poslednji znak.
        const after = model.getLineLastNonWhitespaceColumn(line);
        startColumn = after > 1 ? after - 1 : 1;
        endColumn = after > 1 ? after : maxColumn;
      } else {
        // Inače podvlačimo celu reč na toj poziciji (npr. ime nepoznate promenljive).
        const word = model.getWordAtPosition({ lineNumber: line, column: d.column });
        startColumn = word ? word.startColumn : d.column;
        endColumn = word ? word.endColumn : d.column + 1;
      }
      return {
        severity: this.severity[d.severity] || this.severity.info,
        message: d.message,
        source: 'javac',
        code: d.code || undefined,
        startLineNumber: line,
        startColumn,
        endLineNumber: line,
        endColumn,
      };
    }
  };
})();

/**
 * ============================================================================
 *  java-linter.js — jednostavan Java linter napisan u čistom JavaScript-u
 * ============================================================================
 *
 *  ŠTA RADI?
 *    Analizira Java izvorni kod i vraća listu "dijagnostika" (grešaka,
 *    upozorenja i saveta) sa tačnim pozicijama (linija / kolona).
 *
 *  ZAŠTO U JS-u, KAD VEĆ IMAMO javac?
 *    - Radi trenutno (par milisekundi) dok student kuca — javac traje ~1 s.
 *    - Radi i kada JDK nije instaliran na računaru.
 *    - Proverava i STIL (imenovanje, importi...), što javac ne radi.
 *    - Odličan je primer kako linteri (ESLint, Checkstyle) rade iznutra.
 *
 *  KAKO RADI? (isti princip kao ESLint/Checkstyle, samo pojednostavljeno)
 *    1. TOKENIZACIJA:   "int x = 5;"  ->  [int] [x] [=] [5] [;]
 *    2. ANALIZA STRUKTURE: uparivanje zagrada i određivanje VRSTE svakog
 *       bloka { } — telo klase, telo metode ili inicijalizator niza.
 *       (Npr. ';' se proverava samo u telu metode, ne i u telu klase.)
 *    3. PRAVILA: svako pravilo je mali objekat sa funkcijom check(ctx)
 *       koja prolazi kroz tokene i prijavljuje probleme (registar pravila
 *       na dnu fajla — novo pravilo = novi objekat u nizu RULES).
 *
 *  NEZAVISNOST OD OKRUŽENJA
 *    Modul ne zna ništa o Monacu ni o Electronu — prima string, vraća
 *    obične objekte. Zato se isti fajl:
 *      - učitava u rendereru kao običan <script> (globalna promenljiva
 *        window.JavaLinter), a lint-manager.js rezultate pretvara u
 *        Monaco "markere";
 *      - testira u Node-u preko require() (vidi test/java-linter.test.js).
 *
 *  KOORDINATE
 *    Linije i kolone počinju od 1, a endColumn je "posle poslednjeg
 *    znaka" — tačno kao kod Monaco editora, pa nema preračunavanja.
 *
 *  OGRANIČENJA (svesno prihvaćena)
 *    Ovo NIJE pravi Java parser. Pravila su heuristike: dizajnirana su da
 *    radije PROPUSTE grešku nego da prijave lažnu. Konačan sudija je javac
 *    (pokreće se na :w), čije poruke u panelu Problemi imaju oznaku "javac".
 */

// Ceo modul je u IIFE (funkcija koja se odmah poziva) da ne bi "curele"
// globalne promenljive. Na kraju fajla se izvozi samo javni API.
(function (root) {
  'use strict';

  // ==========================================================================
  // 1. KONSTANTE
  // ==========================================================================

  /** Nivoi ozbiljnosti. lint-manager.js ih mapira na monaco.MarkerSeverity. */
  const Severity = Object.freeze({
    ERROR: 'error',
    WARNING: 'warning',
    INFO: 'info',
  });

  /** Oznake koje Monaco ume da prikaže (1 = "nepotreban kod", bledi tekst). */
  const Tag = Object.freeze({ UNNECESSARY: 1 });

  /** Podrazumevana maksimalna dužina linije (Google stil koristi 100, mnogi timovi 120). */
  const DEFAULT_MAX_LINE_LENGTH = 120;

  /** Rezervisane reči Jave (literali true/false/null su ovde radi jednostavnosti). */
  const KEYWORDS = new Set([
    'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char',
    'class', 'const', 'continue', 'default', 'do', 'double', 'else', 'enum',
    'extends', 'final', 'finally', 'float', 'for', 'goto', 'if', 'implements',
    'import', 'instanceof', 'int', 'interface', 'long', 'native', 'new',
    'package', 'private', 'protected', 'public', 'return', 'short', 'static',
    'strictfp', 'super', 'switch', 'synchronized', 'this', 'throw', 'throws',
    'transient', 'try', 'void', 'volatile', 'while', 'true', 'false', 'null',
  ]);
  // NAPOMENA: var, record, yield, sealed, permits, when... su "kontekstualne"
  // ključne reči — mogu biti i obična imena, pa ih tokenizer vraća kao
  // identifikatore, a pravila ih tretiraju posebno gde je potrebno.

  const PRIMITIVES = new Set(['boolean', 'byte', 'char', 'short', 'int', 'long', 'float', 'double']);

  /** Ključne reči posle kojih ide "( ... )" pa telo naredbe/bloka. */
  const CONTROL_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'synchronized', 'try']);

  /** Kontekstualne reči koje NISU tip, iako su tokenizovane kao identifikatori. */
  const NON_TYPE_IDENTIFIERS = new Set(['yield', 'record', 'permits', 'sealed', 'when', 'non']);

  /**
   * Operatori i interpunkcija. Namerno NEMA '>>' i '>>>': tokenizujemo svaki
   * '>' posebno (isto radi i javac), jer bi inače "List<List<String>>"
   * dalo token '>>' i komplikovalo prepoznavanje generika.
   */
  const OPERATORS = [
    '<<=', '...', '->', '::', '++', '--', '&&', '||', '==', '!=', '<=', '>=',
    '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<',
    '(', ')', '{', '}', '[', ']', ';', ',', '.', '@', '=', '>', '<', '!', '~',
    '?', ':', '+', '-', '*', '/', '&', '|', '^', '%',
  ];

  /** Indeks operatora po prvom znaku, sortiran od najdužeg (longest match). */
  const OPS_BY_FIRST_CHAR = new Map();
  for (const op of [...OPERATORS].sort((a, b) => b.length - a.length)) {
    if (!OPS_BY_FIRST_CHAR.has(op[0])) OPS_BY_FIRST_CHAR.set(op[0], []);
    OPS_BY_FIRST_CHAR.get(op[0]).push(op);
  }

  // Regularni izrazi sa zastavicom "y" (sticky) — traže poklapanje TAČNO na
  // poziciji lastIndex, što je idealno za tokenizer koji ide znak po znak.
  // Zastavica "u" uključuje Unicode klase (\p{L} = bilo koje slovo), jer Java
  // dozvoljava imena poput "brojač" — a naši studenti to i koriste!
  const IDENT_RE = /[\p{L}\p{Nl}_$][\p{L}\p{Nl}\p{Nd}\p{Mn}\p{Mc}\p{Pc}$]*/uy;
  const NUMBER_RE =
    /0[xX][0-9a-fA-F_]+[lL]?|0[bB][01_]+[lL]?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?[lLfFdD]?/y;

  // Konvencije imenovanja (Unicode-svesne, da "brojač" prođe kao camelCase).
  const RE_PASCAL = /^\p{Lu}[\p{L}\p{N}]*$/u;
  const RE_CAMEL = /^\p{Ll}[\p{L}\p{N}]*$/u;
  const RE_CONSTANT = /^\p{Lu}[\p{Lu}\p{N}]*(?:_[\p{Lu}\p{N}]+)*$/u;
  const RE_PACKAGE_PART = /^[a-z][a-z0-9_]*$/;

  // ==========================================================================
  // 2. TOKENIZER (lexer): tekst -> niz tokena
  // ==========================================================================

  /**
   * Token je običan objekat:
   *   { type, value, line, column, endLine, endColumn, start, end }
   * type: 'identifier' | 'keyword' | 'number' | 'string' | 'textblock'
   *       | 'char' | 'punct' | 'comment'
   * start/end su ofseti u stringu (end je isključiv).
   *
   * Komentari se NE stavljaju u glavni niz tokena (pravilima smetaju),
   * nego u poseban niz `comments` — trebaju nam za TODO i prazne catch blokove.
   *
   * @param {string} source
   */
  function tokenize(source) {
    const tokens = [];
    const comments = [];
    const errors = [];
    const len = source.length;
    let i = 0;
    let line = 1;
    let col = 1;

    /** Pomera poziciju do ofseta `end`, uz brojanje linija i kolona. */
    function advanceTo(end) {
      while (i < end) {
        const ch = source.charCodeAt(i++);
        if (ch === 10 /* \n */) {
          line++;
          col = 1;
        } else if (ch === 13 /* \r */) {
          // \r\n je JEDAN prelom reda (Windows). '\n' trošimo i ako je tačno na
          // granici `end`, inače bi se isti prelom brojao dvaput.
          if (source.charCodeAt(i) === 10) i++;
          line++;
          col = 1;
        } else {
          col++;
        }
      }
    }

    function make(type, start, startLine, startCol) {
      return {
        type,
        value: source.slice(start, i),
        line: startLine,
        column: startCol,
        endLine: line,
        endColumn: col,
        start,
        end: i,
      };
    }

    function error(message, startLine, startCol, length) {
      errors.push({
        ruleId: 'syntax/unterminated',
        severity: Severity.ERROR,
        message,
        startLineNumber: startLine,
        startColumn: startCol,
        endLineNumber: startLine,
        endColumn: startCol + Math.max(1, length),
      });
    }

    while (i < len) {
      const ch = source[i];

      // --- 1) Beline -------------------------------------------------------
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') {
        advanceTo(i + 1);
        continue;
      }

      const start = i;
      const startLine = line;
      const startCol = col;

      // --- 2) Komentari -----------------------------------------------------
      if (ch === '/' && source[i + 1] === '/') {
        let end = i + 2;
        while (end < len && source[end] !== '\n' && source[end] !== '\r') end++;
        advanceTo(end);
        comments.push(make('comment', start, startLine, startCol));
        continue;
      }
      if (ch === '/' && source[i + 1] === '*') {
        const close = source.indexOf('*/', i + 2);
        advanceTo(close === -1 ? len : close + 2);
        const tok = make('comment', start, startLine, startCol);
        tok.isJavadoc = tok.value.startsWith('/**') && tok.value !== '/**/';
        comments.push(tok);
        if (close === -1) {
          error('Komentar /* nije zatvoren — nedostaje */', startLine, startCol, 2);
        }
        continue;
      }

      // --- 3) Text block """ ... """ (Java 15+) --------------------------------
      if (source.startsWith('"""', i)) {
        let j = i + 3;
        let closed = false;
        while (j < len) {
          if (source[j] === '\\') { j += 2; continue; }
          if (source.startsWith('"""', j)) { j += 3; closed = true; break; }
          j++;
        }
        advanceTo(Math.min(j, len));
        tokens.push(make('textblock', start, startLine, startCol));
        if (!closed) error('Text block """ nije zatvoren — nedostaje """', startLine, startCol, 3);
        continue;
      }

      // --- 4) String i karakter literali ------------------------------------
      if (ch === '"' || ch === "'") {
        let j = i + 1;
        let closed = false;
        while (j < len) {
          const c = source[j];
          if (c === '\\') {
            // Escape sekvenca (\n, \", \\...). Kosa crta na kraju reda je greška,
            // pa tu prekidamo da string ne bi "pojeo" sledeću liniju.
            if (source[j + 1] === '\n' || source[j + 1] === '\r') break;
            j += 2;
            continue;
          }
          if (c === ch) { j++; closed = true; break; }
          if (c === '\n' || c === '\r') break; // obični stringovi ne smeju preko reda
          j++;
        }
        advanceTo(Math.min(j, len));
        tokens.push(make(ch === '"' ? 'string' : 'char', start, startLine, startCol));
        if (!closed) {
          error(
            ch === '"'
              ? 'String nije zatvoren — nedostaje " pre kraja reda'
              : "Karakter literal nije zatvoren — nedostaje ' pre kraja reda",
            startLine, startCol, 1,
          );
        }
        continue;
      }

      // --- 5) Brojevi ---------------------------------------------------------
      if ((ch >= '0' && ch <= '9') || (ch === '.' && source[i + 1] >= '0' && source[i + 1] <= '9')) {
        NUMBER_RE.lastIndex = i;
        const m = NUMBER_RE.exec(source);
        advanceTo(i + (m ? m[0].length : 1));
        tokens.push(make('number', start, startLine, startCol));
        continue;
      }

      // --- 6) Identifikatori i ključne reči ---------------------------------
      IDENT_RE.lastIndex = i;
      const im = IDENT_RE.exec(source);
      if (im) {
        advanceTo(i + im[0].length);
        tokens.push(make(KEYWORDS.has(im[0]) ? 'keyword' : 'identifier', start, startLine, startCol));
        continue;
      }

      // --- 7) Operatori i interpunkcija (najduže poklapanje) -----------------
      const candidates = OPS_BY_FIRST_CHAR.get(ch);
      const op = candidates && candidates.find((o) => source.startsWith(o, i));
      if (op) {
        advanceTo(i + op.length);
        tokens.push(make('punct', start, startLine, startCol));
        continue;
      }

      // --- 8) Nepoznat znak (npr. # ili `) ------------------------------------
      advanceTo(i + 1);
      errors.push({
        ruleId: 'syntax/unterminated',
        severity: Severity.ERROR,
        message: `Neočekivan znak '${ch}' — Java ga ne poznaje`,
        startLineNumber: startLine,
        startColumn: startCol,
        endLineNumber: startLine,
        endColumn: startCol + 1,
      });
    }

    return { tokens, comments, errors };
  }

  // ==========================================================================
  // 3. ANALIZA STRUKTURE: zagrade i vrste blokova
  // ==========================================================================

  /**
   * Za svaki token računamo:
   *   blockOf[i]  — indeks '{' koja otvara blok u kom je token (-1 = vrh fajla)
   *   depthOf[i]  — dubina ( i [ zagrada UNUTAR tog bloka
   *   kindOf[i]   — vrsta bloka: 'top' | 'class' | 'enum' | 'code' | 'array'
   *   inEnumConstants[i] — da li je token u listi enum konstanti (pre prvog ';')
   *
   * Vrsta bloka je ključna za smislena pravila:
   *   class { int x = 5; void f() { x++; } }
   *         ^ 'class' (telo klase)  ^ 'code' (telo metode)
   *   int[] a = { 1, 2 };   <- 'array' (zarezi, bez ';')
   */
  function analyze(tokens) {
    const n = tokens.length;
    const match = new Int32Array(n).fill(-1);
    const bracketProblems = [];

    // ---- 3a) Uparivanje zagrada pomoću STEKA ----------------------------------
    // Klasičan algoritam: otvorenu zagradu stavimo na stek, a zatvorena mora
    // da odgovara onoj na vrhu steka. Uz mali "oporavak" (recovery) da jedna
    // greška ne bi proizvela lavinu lažnih grešaka posle nje.
    const PAIRS = { ')': '(', ']': '[', '}': '{' };
    const stack = [];
    for (let i = 0; i < n; i++) {
      const t = tokens[i];
      if (t.type !== 'punct') continue;
      if (t.value === '(' || t.value === '[' || t.value === '{') {
        stack.push(i);
      } else if (t.value === ')' || t.value === ']' || t.value === '}') {
        const want = PAIRS[t.value];
        let k = stack.length - 1;
        while (k >= 0 && tokens[stack[k]].value !== want) k--;
        if (k < 0) {
          bracketProblems.push({ index: i, kind: 'unexpected' });
          continue;
        }
        // Sve otvorene zagrade iznad pronađene ostale su nezatvorene.
        while (stack.length - 1 > k) bracketProblems.push({ index: stack.pop(), kind: 'unclosed' });
        const open = stack.pop();
        match[open] = i;
        match[i] = open;
      }
    }
    while (stack.length) bracketProblems.push({ index: stack.pop(), kind: 'unclosed' });

    // ---- 3b) Blokovi i dubina zagrada ----------------------------------------
    const blockOf = new Int32Array(n);
    const depthOf = new Int32Array(n);
    const kindOf = new Array(n);
    const inEnumConstants = new Uint8Array(n);
    const blocks = new Map();
    const a = { match, bracketProblems, blockOf, depthOf, kindOf, inEnumConstants, blocks };

    const TOP = { open: -1, close: -1, kind: 'top', depth: 0, constantsDone: true, isInterface: false };
    const ctxStack = [TOP];

    const record = (i, cur) => {
      blockOf[i] = cur.open;
      depthOf[i] = cur.depth;
      kindOf[i] = cur.kind;
      inEnumConstants[i] = cur.kind === 'enum' && !cur.constantsDone ? 1 : 0;
    };

    for (let i = 0; i < n; i++) {
      const t = tokens[i];
      let cur = ctxStack[ctxStack.length - 1];
      if (t.type === 'punct') {
        if (t.value === '{') {
          record(i, cur); // sama '{' pripada spoljnjem bloku
          const info = classifyBlock(tokens, i, a, cur);
          const block = {
            open: i,
            close: match[i],
            kind: info.kind,
            isInterface: !!info.isInterface,
            depth: 0,
            constantsDone: info.kind !== 'enum',
          };
          blocks.set(i, block);
          ctxStack.push(block);
          continue;
        }
        if (t.value === '}') {
          const open = match[i];
          if (open !== -1 && blocks.has(open)) {
            while (ctxStack.length > 1 && ctxStack[ctxStack.length - 1].open !== open) ctxStack.pop();
            if (ctxStack.length > 1) ctxStack.pop();
          }
          cur = ctxStack[ctxStack.length - 1];
          record(i, cur);
          continue;
        }
        if (t.value === '(' || t.value === '[') {
          record(i, cur);
          cur.depth++;
          continue;
        }
        if (t.value === ')' || t.value === ']') {
          if (cur.depth > 0) cur.depth--;
          record(i, cur);
          continue;
        }
        if (t.value === ';' && cur.kind === 'enum' && cur.depth === 0 && !cur.constantsDone) {
          record(i, cur);
          cur.constantsDone = true; // posle ';' u enum-u idu polja i metode
          continue;
        }
      }
      record(i, cur);
    }
    return a;
  }

  /**
   * Indeks prvog tokena naredbe/deklaracije kojoj pripada token na poziciji i.
   * Idemo unazad do ';', '{' ili '}' na istom nivou (dubina 0 u istom bloku).
   * Ugnježdene blokove (npr. telo lambde u argumentima) preskačemo celе.
   */
  function statementStart(tokens, i, a, blockOpen) {
    let k = i - 1;
    while (k >= 0) {
      if (a.blockOf[k] !== blockOpen) break; // došli smo do '{' koja otvara blok
      const t = tokens[k];
      if (t.type === 'punct') {
        if (t.value === '}' && a.depthOf[k] > 0 && a.match[k] !== -1) {
          k = a.match[k] - 1; // preskoči ceo ugnježdeni blok
          continue;
        }
        if (a.depthOf[k] === 0 && (t.value === ';' || t.value === '{' || t.value === '}')) break;
      }
      k--;
    }
    return k + 1;
  }

  /**
   * Određuje vrstu bloka koji otvara '{' na poziciji i, gledajući šta mu
   * prethodi. Primeri:
   *   class A {            -> 'class'      (zaglavlje sadrži "class")
   *   enum Boja {          -> 'enum'
   *   void f() {           -> 'code'       (posle ')' metode)
   *   if (x) {             -> 'code'       (posle ')' kontrolne naredbe)
   *   new Runnable() {     -> 'class'      (anonimna klasa)
   *   x -> {               -> 'code'       (telo lambde)
   *   int[] a = {          -> 'array'      (inicijalizator niza)
   */
  function classifyBlock(tokens, i, a, enclosing) {
    const p = tokens[i - 1];
    if (!p) return { kind: 'code' };

    // 1) Deklaracija tipa: zaglavlje sadrži class / interface / enum / record.
    const start = statementStart(tokens, i, a, enclosing.open);
    for (let k = start; k < i; k++) {
      const t = tokens[k];
      if (t.type === 'keyword' && (t.value === 'class' || t.value === 'interface' || t.value === 'enum')) {
        if (tokens[k - 1] && tokens[k - 1].value === '.') continue; // Foo.class nije deklaracija
        if (t.value === 'enum') return { kind: 'enum' };
        return { kind: 'class', isInterface: t.value === 'interface' };
      }
      if (isRecordKeyword(tokens, k)) return { kind: 'class' };
    }

    // 2) Na osnovu tokena neposredno ispred '{'.
    if (p.value === '->') return { kind: 'code' };
    if (p.type === 'keyword') {
      if (['else', 'try', 'finally', 'do', 'static', 'synchronized'].includes(p.value)) return { kind: 'code' };
      if (p.value === 'default') return { kind: 'array' }; // podrazumevana vrednost u anotaciji
    }
    if (p.type === 'punct') {
      if (p.value === '=' || p.value === ']' || p.value === '(') return { kind: 'array' };
      if ((p.value === ',' || p.value === '{') && enclosing.kind === 'array') return { kind: 'array' };
      if (p.value === ')') {
        const open = a.match[i - 1];
        const before = open > 0 ? tokens[open - 1] : undefined;
        if (before && before.type === 'keyword' && CONTROL_KEYWORDS.has(before.value)) return { kind: 'code' };
        if (open > 0 && isAnonymousClassCall(tokens, open)) return { kind: 'class' };
        if (enclosing.kind === 'enum' && !enclosing.constantsDone && before && before.type === 'identifier') {
          return { kind: 'class' }; // telo enum konstante: CRVENA("c") { ... }
        }
        return { kind: 'code' };
      }
    }
    if (p.type === 'identifier' && enclosing.kind === 'enum' && !enclosing.constantsDone) {
      return { kind: 'class' }; // telo enum konstante bez argumenata: CRVENA { ... }
    }
    return { kind: 'code' };
  }

  /** "record Tačka(" — kontekstualna reč record ispred imena i zagrade. */
  function isRecordKeyword(tokens, k) {
    const t = tokens[k];
    return (
      t.type === 'identifier' && t.value === 'record' &&
      tokens[k + 1] && tokens[k + 1].type === 'identifier' &&
      tokens[k + 2] && (tokens[k + 2].value === '(' || tokens[k + 2].value === '<')
    );
  }

  /** Da li zagrada na poziciji `open` pripada izrazu "new Tip<...>(...)"? */
  function isAnonymousClassCall(tokens, open) {
    let j = open - 1;
    if (tokens[j] && tokens[j].value === '>') {
      j = genericOpenIndex(tokens, j);
      if (j < 0) return false;
      j--;
    }
    if (!tokens[j] || tokens[j].type !== 'identifier') return false;
    while (tokens[j - 1] && tokens[j - 1].value === '.' && tokens[j - 2] && tokens[j - 2].type === 'identifier') j -= 2;
    return !!(tokens[j - 1] && tokens[j - 1].value === 'new');
  }

  /**
   * Za '>' na poziciji i vraća indeks odgovarajućeg '<' ako je u pitanju
   * GENERIČKI tip (List<String>), a -1 ako je to operator poređenja (a > b).
   * Između < i > generika smeju da stoje samo "tipski" tokeni.
   */
  function genericOpenIndex(tokens, i) {
    let depth = 0;
    for (let k = i; k >= 0; k--) {
      const t = tokens[k];
      if (t.type === 'punct' && t.value === '>') depth++;
      else if (t.type === 'punct' && t.value === '<') {
        depth--;
        if (depth === 0) {
          const before = tokens[k - 1];
          // Ispred '<' mora biti ime tipa (List<...>) ili '.' (Foo.<T>bar()).
          if (before && (before.value === '.' || (before.type === 'identifier' && /^\p{Lu}/u.test(before.value)))) return k;
          return -1;
        }
      } else if (
        t.type === 'identifier' ||
        (t.type === 'keyword' && (t.value === 'extends' || t.value === 'super' || PRIMITIVES.has(t.value))) ||
        (t.type === 'punct' && [',', '.', '?', '[', ']', '&'].includes(t.value))
      ) {
        continue;
      } else {
        return -1;
      }
    }
    return -1;
  }

  /**
   * Da li token na poziciji i može da bude KRAJ TIPA u deklaraciji?
   *   String ime | int x | List<String> lista | int[] niz | String... args
   */
  function isTypeEnd(tokens, i) {
    const t = tokens[i];
    if (!t) return false;
    if (t.type === 'identifier') return !NON_TYPE_IDENTIFIERS.has(t.value);
    if (t.type === 'keyword') return PRIMITIVES.has(t.value) || t.value === 'void';
    if (t.type === 'punct') {
      if (t.value === '>') return genericOpenIndex(tokens, i) >= 0;
      if (t.value === ']') return !!(tokens[i - 1] && tokens[i - 1].value === '['); // samo "[]"
      if (t.value === '...') return true;
    }
    return false;
  }

  /** Da li token i pripada anotaciji (@Override, @SuppressWarnings("x"))? */
  function isPartOfAnnotation(tokens, i, a) {
    let j = i;
    if (tokens[j].value === ')') {
      const open = a.match[j];
      if (open <= 0) return false;
      j = open - 1;
    }
    if (!tokens[j] || tokens[j].type !== 'identifier') return false;
    while (tokens[j - 1] && tokens[j - 1].value === '.' && tokens[j - 2] && tokens[j - 2].type === 'identifier') j -= 2;
    return !!(tokens[j - 1] && tokens[j - 1].value === '@');
  }

  /** Za ')' vraća ključnu reč ispred odgovarajuće '(' (if/for/while...) ili null. */
  function controlKeywordOf(tokens, closeIndex, a) {
    const open = a.match[closeIndex];
    if (open <= 0) return null;
    const before = tokens[open - 1];
    return before && before.type === 'keyword' && CONTROL_KEYWORDS.has(before.value) ? before.value : null;
  }

  /** Da li je 'while' na poziciji w deo do { ... } while (...); petlje? */
  function isDoWhile(tokens, w, a) {
    const prev = tokens[w - 1];
    if (!prev || prev.value !== '}') return false;
    const open = a.match[w - 1];
    return open > 0 && tokens[open - 1] && tokens[open - 1].value === 'do';
  }

  /**
   * Prolazi kroz deklaracije promenljivih i vraća listu
   * { nameIndex, typeIndex, type, isConstant, isField }.
   * Deklaracija = "kraj tipa" + ime + jedan od = ; , : )
   */
  function collectVariableDeclarations(tokens, a) {
    const result = [];
    const FOLLOW = new Set(['=', ';', ',', ':', ')']);
    for (let i = 1; i < tokens.length - 1; i++) {
      const t = tokens[i];
      if (t.type !== 'identifier') continue;
      const kind = a.kindOf[i];
      if (kind === 'top' || kind === 'array') continue;
      if (a.inEnumConstants[i]) continue; // enum konstante imaju svoje pravilo
      const next = tokens[i + 1];
      if (!(next.type === 'punct' && FOLLOW.has(next.value))) continue;
      if (!isTypeEnd(tokens, i - 1)) continue;
      if (next.value === ')' && tokens[i - 1].value === '(') continue;

      const isField = (kind === 'class' || kind === 'enum') && a.depthOf[i] === 0;
      let isConstant = false;
      if (isField) {
        const block = a.blocks.get(a.blockOf[i]);
        if (block && block.isInterface) {
          isConstant = true; // polja interfejsa su implicitno public static final
        } else {
          const s = statementStart(tokens, i, a, a.blockOf[i]);
          let hasStatic = false;
          let hasFinal = false;
          for (let k = s; k < i; k++) {
            if (tokens[k].value === 'static') hasStatic = true;
            if (tokens[k].value === 'final') hasFinal = true;
          }
          isConstant = hasStatic && hasFinal;
        }
      }
      const typeTok = tokens[i - 1];
      let type = typeTok.value;
      if (typeTok.value === '>') {
        const lt = genericOpenIndex(tokens, i - 1);
        type = lt > 0 ? tokens[lt - 1].value : '?';
      } else if (typeTok.value === ']' || typeTok.value === '...') {
        type = '[]';
      }
      result.push({ nameIndex: i, typeIndex: i - 1, type, isConstant, isField });
    }
    return result;
  }

  // --- Pomoćne funkcije za predloge imena ---------------------------------------
  function splitWords(name) {
    return name
      .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
      .split(/[_\s$]+/)
      .filter(Boolean)
      .map((w) => w.toLowerCase());
  }
  const toPascalCase = (name) => splitWords(name).map((w) => w[0].toUpperCase() + w.slice(1)).join('');
  const toCamelCase = (name) => {
    const p = toPascalCase(name);
    return p ? p[0].toLowerCase() + p.slice(1) : name;
  };
  const toConstantCase = (name) => splitWords(name).map((w) => w.toUpperCase()).join('_');

  /** Skraćuje dugačak tekst tokena za prikaz u poruci. */
  const short = (text, max = 25) => (text.length > max ? text.slice(0, max - 1) + '…' : text);

  // ==========================================================================
  // 4. PRAVILA
  // ==========================================================================
  //
  // Svako pravilo: { id, severity, title, description, check(ctx) }.
  // ctx.report(tokenIliOpseg, poruka, dodatno?) prijavljuje problem.
  //
  // KAKO DODATI NOVO PRAVILO? (zadatak za vežbu)
  //   1. Dodajte objekat u niz RULES (dole).
  //   2. U check(ctx) prođite kroz ctx.tokens i pozovite ctx.report(...).
  //   3. Napišite test u test/java-linter.test.js.

  const RULES = [
    {
      id: 'syntax/brackets',
      severity: Severity.ERROR,
      title: 'Uparene zagrade',
      description: 'Svaka ( [ { mora imati odgovarajuću zatvorenu zagradu.',
      check(ctx) {
        for (const problem of ctx.analysis.bracketProblems) {
          const t = ctx.tokens[problem.index];
          if (problem.kind === 'unclosed') {
            const closer = { '(': ')', '[': ']', '{': '}' }[t.value];
            ctx.report(t, `Zagrada '${t.value}' nije zatvorena — nedostaje '${closer}'`);
          } else {
            ctx.report(t, `Višak zatvorene zagrade '${t.value}' — nema para`);
          }
        }
      },
    },

    {
      id: 'syntax/semicolon',
      severity: Severity.ERROR,
      title: 'Tačka-zarez na kraju naredbe',
      description:
        'Heuristika: naredba se završava na kraju reda (npr. zatvorenom zagradom ili ' +
        'literalom), a sledeći red počinje novu naredbu — znači da nedostaje ";".',
      check(ctx) {
        const { tokens, analysis: a } = ctx;
        // Tokeni kojima novi red može da NASTAVI izraz (onda ';' ne fali).
        const CONTINUATION = new Set([
          '.', ',', ';', ')', ']', '?', ':', '->', '::', '(', '[', '{', '=', '+', '-', '*', '/', '%',
          '&&', '||', '&', '|', '^', '==', '!=', '<', '>', '<=', '>=', '+=', '-=', '*=', '/=', '%=',
          '&=', '|=', '^=', '<<', '<<=', '++', '--', '!', '~', '@', '...',
        ]);
        const HEADER_CONTINUATION = new Set(['extends', 'implements', 'throws', 'permits', 'instanceof']);

        for (let i = 0; i < tokens.length - 1; i++) {
          const t = tokens[i];
          const n = tokens[i + 1];
          if (n.line <= t.endLine) continue; // gledamo samo poslednji token u redu
          if (a.depthOf[i] !== 0) continue; // unutar ( ) ili [ ] naredba nije gotova

          const kind = a.kindOf[i];
          if (kind !== 'code' && kind !== 'class' && kind !== 'enum') continue;
          if (a.inEnumConstants[i]) continue;
          if (!endsExpression(tokens, i)) continue;
          if (isPartOfAnnotation(tokens, i, a)) continue;
          if (t.value === ')' && controlKeywordOf(tokens, i, a)) continue; // if (x) \n naredba;

          // Šta je na početku sledećeg reda?
          if (n.type === 'punct') {
            if (n.value === '}') {
              if (a.match[i + 1] !== a.blockOf[i]) continue; // mora da zatvara ISTI blok
            } else if (CONTINUATION.has(n.value)) {
              continue;
            }
          }
          if (HEADER_CONTINUATION.has(n.value)) continue;
          // "String\nime = ..." je (retka, ali) ispravna deklaracija u dva reda.
          if (n.type === 'identifier' && (t.type === 'identifier' || t.value === ']')) continue;
          // break/continue mogu da imaju labelu u sledećem redu.
          if ((t.value === 'break' || t.value === 'continue') && n.type === 'identifier') continue;

          // U telu klase proveravamo samo polja sa inicijalizacijom (int x = 5).
          if (kind === 'class' || kind === 'enum') {
            const s = statementStart(tokens, i, a, a.blockOf[i]);
            let hasAssign = false;
            for (let k = s; k < i; k++) {
              if (tokens[k].value === '=' && a.depthOf[k] === 0 && a.blockOf[k] === a.blockOf[i]) hasAssign = true;
            }
            if (!hasAssign) continue;
          }

          ctx.report(t, `Nedostaje ';' posle '${short(t.value)}' — svaka naredba se završava tačka-zarezom`);
        }

        function endsExpression(toks, i) {
          const t = toks[i];
          switch (t.type) {
            case 'identifier':
            case 'number':
            case 'string':
            case 'textblock':
            case 'char':
              return true;
            case 'keyword':
              return (
                ['this', 'true', 'false', 'null', 'break', 'continue'].includes(t.value) ||
                (t.value === 'class' && toks[i - 1] && toks[i - 1].value === '.')
              );
            case 'punct':
              return t.value === ')' || t.value === ']' || t.value === '++' || t.value === '--';
            default:
              return false;
          }
        }
      },
    },

    {
      id: 'structure/public-class-name',
      severity: Severity.ERROR,
      title: 'Javna klasa i ime fajla',
      description: 'Javna (public) klasa mora da se zove isto kao fajl: Main.java -> public class Main.',
      check(ctx) {
        if (!ctx.fileName || !/\.java$/i.test(ctx.fileName)) return;
        const expected = ctx.fileName.replace(/\.java$/i, '');
        const { tokens, analysis: a } = ctx;
        let publicCount = 0;
        for (let i = 0; i < tokens.length - 1; i++) {
          if (a.kindOf[i] !== 'top') continue;
          const t = tokens[i];
          const isTypeKw =
            (t.type === 'keyword' && ['class', 'interface', 'enum'].includes(t.value) &&
              !(tokens[i - 1] && tokens[i - 1].value === '.')) ||
            isRecordKeyword(tokens, i);
          if (!isTypeKw) continue;
          const nameTok = tokens[i + 1];
          if (!nameTok || nameTok.type !== 'identifier') continue;
          const s = statementStart(tokens, i, a, -1);
          let isPublic = false;
          for (let k = s; k < i; k++) if (tokens[k].value === 'public') isPublic = true;
          if (!isPublic) continue;
          publicCount++;
          if (publicCount > 1) {
            ctx.report(nameTok, `Fajl može imati samo jednu javnu (public) klasu — '${nameTok.value}' je višak`);
          } else if (nameTok.value !== expected) {
            ctx.report(
              nameTok,
              `Javna klasa '${nameTok.value}' mora biti u fajlu '${nameTok.value}.java' (ovaj fajl je '${ctx.fileName}')`,
            );
          }
        }
      },
    },

    {
      id: 'bug/unreachable-code',
      severity: Severity.ERROR,
      title: 'Nedostižan kod',
      description: 'Naredba odmah posle return/throw/break/continue u istom bloku nikada se ne izvršava.',
      check(ctx) {
        const { tokens, analysis: a } = ctx;
        const JUMPS = new Set(['return', 'throw', 'break', 'continue']);
        for (let i = 0; i < tokens.length; i++) {
          const t = tokens[i];
          if (t.type !== 'keyword' || !JUMPS.has(t.value)) continue;
          if (a.kindOf[i] !== 'code' || a.depthOf[i] !== 0) continue;
          const prev = tokens[i - 1];
          // "if (x) return;" ili "else return;" — return je telo uslova, ne blokira ostatak.
          if (prev && prev.value === ')' && controlKeywordOf(tokens, i - 1, a)) continue;
          if (prev && (prev.value === 'else' || prev.value === 'do' || prev.value === '->')) continue;

          // Pronađi ';' koji završava ovu naredbu (u istom bloku, dubina 0).
          let end = i + 1;
          while (end < tokens.length && !(tokens[end].value === ';' && a.blockOf[end] === a.blockOf[i] && a.depthOf[end] === 0)) {
            if (a.blockOf[end] !== a.blockOf[i] && tokens[end].value === '}' && a.match[end] === a.blockOf[i]) break;
            end++;
          }
          const next = tokens[end + 1];
          if (!next || tokens[end].value !== ';') continue;
          if (next.value === '}' || next.value === 'case' || next.value === 'default') continue;
          if (a.blockOf[end + 1] !== a.blockOf[i]) continue;
          ctx.report(next, `Nedostižan kod — posle '${t.value}' ova naredba se nikada neće izvršiti`);
        }
      },
    },

    {
      id: 'bug/string-equality',
      severity: Severity.WARNING,
      title: 'Poređenje stringova sa ==',
      description: "'==' za objekte poredi REFERENCE (da li je isti objekat), a ne sadržaj. Za String koristite equals().",
      check(ctx) {
        const { tokens } = ctx;
        const types = new Map();
        for (const d of ctx.declarations) {
          const name = tokens[d.nameIndex].value;
          if (!types.has(name)) types.set(name, new Set());
          types.get(name).add(d.type);
        }
        const isString = (tok) => tok && (tok.type === 'string' || tok.type === 'textblock');
        const isStringVar = (i) => {
          const tok = tokens[i];
          if (!tok || tok.type !== 'identifier') return false;
          if (tokens[i - 1] && tokens[i - 1].value === '.') return false; // obj.polje — ne znamo tip
          const after = tokens[i + 1];
          if (after && (after.value === '.' || after.value === '(' || after.value === '[')) return false;
          const set = types.get(tok.value);
          return !!set && set.size === 1 && set.has('String');
        };
        for (let i = 1; i < tokens.length - 1; i++) {
          const t = tokens[i];
          if (t.type !== 'punct' || (t.value !== '==' && t.value !== '!=')) continue;
          const left = tokens[i - 1];
          const right = tokens[i + 1];
          const literalCase = isString(left) || isString(right);
          if (!literalCase && !(isStringVar(i - 1) && isStringVar(i + 1))) continue;
          // Predlog: literal ide levo — "da".equals(x) je bezbedno i kad je x null.
          const lit = isString(left) ? left : isString(right) ? right : null;
          const other = lit === left ? right : left;
          const suggestion = lit ? `${short(lit.value, 20)}.equals(${short(other.value, 20)})` : `${left.value}.equals(${right.value})`;
          ctx.report(
            t,
            `Stringovi se ne porede sa '${t.value}' (poredi reference, ne sadržaj). ` +
              `Koristite ${t.value === '!=' ? '!' : ''}${suggestion}`,
          );
        }
      },
    },

    {
      id: 'bug/empty-statement',
      severity: Severity.WARNING,
      title: "Prazna naredba posle if/for/while",
      description: "'if (x);' — tačka-zarez odmah posle uslova znači da uslov ne kontroliše ništa.",
      check(ctx) {
        const { tokens, analysis: a } = ctx;
        for (let i = 1; i < tokens.length; i++) {
          if (tokens[i].value !== ';' || tokens[i - 1].value !== ')') continue;
          const kw = controlKeywordOf(tokens, i - 1, a);
          if (kw !== 'if' && kw !== 'for' && kw !== 'while') continue;
          const kwIndex = a.match[i - 1] - 1;
          if (kw === 'while' && isDoWhile(tokens, kwIndex, a)) continue; // do { } while (x); je ispravno
          ctx.report(tokens[i], `Prazna naredba: ';' odmah posle ${kw}(...) — telo ${kw === 'if' ? 'uslova' : 'petlje'} je prazno. Obrišite ';'`);
        }
      },
    },

    {
      id: 'bug/assignment-in-condition',
      severity: Severity.WARNING,
      title: "Dodela '=' u uslovu",
      description: "if (x = 5) — verovatno je trebalo '=='.",
      check(ctx) {
        const { tokens, analysis: a } = ctx;
        for (let i = 0; i < tokens.length - 1; i++) {
          const t = tokens[i];
          if (t.type !== 'keyword' || (t.value !== 'if' && t.value !== 'while')) continue;
          const open = i + 1;
          if (tokens[open].value !== '(' || a.match[open] < 0) continue;
          for (let k = open + 1; k < a.match[open]; k++) {
            // Samo DIREKTNO unutar zagrada uslova: idiom "while ((line = r.readLine()) != null)"
            // ima dodelu u dodatnim zagradama i to je u redu.
            if (a.blockOf[k] !== a.blockOf[open] || a.depthOf[k] !== a.depthOf[open] + 1) continue;
            if (tokens[k].value === '=') {
              ctx.report(tokens[k], "Dodela '=' u uslovu — da li ste mislili '=='?");
            }
          }
        }
      },
    },

    {
      id: 'bug/empty-catch',
      severity: Severity.WARNING,
      title: 'Prazan catch blok',
      description: 'Prazan catch "guta" izuzetak — greška nestaje bez traga.',
      check(ctx) {
        const { tokens, analysis: a } = ctx;
        for (let i = 0; i < tokens.length - 3; i++) {
          if (tokens[i].value !== 'catch' || tokens[i + 1].value !== '(') continue;
          const close = a.match[i + 1];
          if (close < 0 || !tokens[close + 1] || tokens[close + 1].value !== '{') continue;
          const bodyOpen = close + 1;
          if (a.match[bodyOpen] !== bodyOpen + 1) continue; // telo nije prazno
          const from = tokens[bodyOpen].end;
          const to = tokens[bodyOpen + 1].start;
          if (ctx.comments.some((c) => c.start >= from && c.end <= to)) continue; // komentar = svesna odluka
          ctx.report(
            { start: tokens[i], end: tokens[bodyOpen + 1] },
            'Prazan catch blok "guta" izuzetak. Ispišite ga (e.printStackTrace()) ili dodajte komentar zašto se ignoriše',
          );
        }
      },
    },

    {
      id: 'style/unused-import',
      severity: Severity.WARNING,
      title: 'Nekorišćen import',
      description: 'Import koji se nigde ne koristi samo zbunjuje čitaoca.',
      check(ctx) {
        const { tokens } = ctx;
        const imports = [];
        const importTokenIdx = new Set();
        for (let i = 0; i < tokens.length; i++) {
          if (tokens[i].value !== 'import' && tokens[i].value !== 'package') continue;
          if (ctx.analysis.kindOf[i] !== 'top') continue;
          let j = i;
          while (j < tokens.length && tokens[j].value !== ';') importTokenIdx.add(j++);
          importTokenIdx.add(j);
          if (tokens[i].value === 'import') imports.push({ start: i, end: Math.min(j, tokens.length - 1) });
        }
        const used = new Set();
        tokens.forEach((t, idx) => {
          if (t.type === 'identifier' && !importTokenIdx.has(idx)) used.add(t.value);
        });
        const javadoc = ctx.comments.filter((c) => c.isJavadoc).map((c) => c.value).join('\n');

        for (const imp of imports) {
          const last = tokens[imp.end - 1];
          if (!last || last.value === '*' || last.type !== 'identifier') continue;
          const name = last.value;
          if (used.has(name)) continue;
          if (new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`).test(javadoc)) continue; // {@link Ime} u Javadoc-u
          const fq = tokens.slice(imp.start + 1, imp.end).map((t) => t.value).join('').replace(/^static/, 'static ');
          ctx.report({ start: tokens[imp.start], end: tokens[imp.end] }, `Import '${fq}' se ne koristi`, {
            tags: [Tag.UNNECESSARY],
          });
        }
      },
    },

    {
      id: 'style/wildcard-import',
      severity: Severity.INFO,
      title: "Import sa '*'",
      description: 'Eksplicitni importi jasno pokazuju od čega klasa zavisi.',
      check(ctx) {
        const { tokens } = ctx;
        for (let i = 2; i < tokens.length; i++) {
          if (tokens[i].value === '*' && tokens[i - 1].value === '.' && ctx.analysis.kindOf[i] === 'top') {
            let s = i;
            while (s > 0 && tokens[s].value !== 'import') s--;
            if (tokens[s].value === 'import') {
              ctx.report({ start: tokens[s], end: tokens[i] }, "Import sa '*' uvozi ceo paket — bolje je navesti tačno koje klase koristite");
            }
          }
        }
      },
    },

    {
      id: 'style/naming',
      severity: Severity.INFO,
      title: 'Konvencije imenovanja',
      description: 'Klase PascalCase, metode i promenljive camelCase, konstante VELIKA_SLOVA, paketi mala slova.',
      check(ctx) {
        const { tokens, analysis: a } = ctx;

        for (let i = 0; i < tokens.length - 1; i++) {
          const t = tokens[i];

          // a) Imena tipova: class / interface / enum / record Ime
          const isTypeKw =
            (t.type === 'keyword' && ['class', 'interface', 'enum'].includes(t.value) &&
              !(tokens[i - 1] && tokens[i - 1].value === '.')) ||
            isRecordKeyword(tokens, i);
          if (isTypeKw) {
            const nameTok = tokens[i + 1];
            if (nameTok && nameTok.type === 'identifier' && !RE_PASCAL.test(nameTok.value)) {
              ctx.report(nameTok, `Ime tipa '${nameTok.value}' treba da bude PascalCase, npr. '${toPascalCase(nameTok.value)}'`);
            }
            continue;
          }

          // b) Imena metoda: u telu klase, "tip ime(" (konstruktor ima modifikator ispred, ne tip)
          if (
            t.type === 'identifier' && tokens[i + 1].value === '(' &&
            (a.kindOf[i] === 'class' || a.kindOf[i] === 'enum') && a.depthOf[i] === 0 &&
            !a.inEnumConstants[i] && isTypeEnd(tokens, i - 1) && !RE_CAMEL.test(t.value)
          ) {
            ctx.report(t, `Ime metode '${t.value}' treba da bude camelCase, npr. '${toCamelCase(t.value)}'`);
            continue;
          }

          // c) Enum konstante: VELIKA_SLOVA
          if (
            t.type === 'identifier' && a.inEnumConstants[i] && a.depthOf[i] === 0 &&
            tokens[i - 1] && (tokens[i - 1].value === '{' || tokens[i - 1].value === ',') &&
            [',', ';', '(', '{', '}'].includes(tokens[i + 1].value) && !RE_CONSTANT.test(t.value)
          ) {
            ctx.report(t, `Enum konstanta '${t.value}' treba da bude VELIKIM_SLOVIMA, npr. '${toConstantCase(t.value)}'`);
          }
        }

        // d) Promenljive, parametri, polja i konstante
        for (const d of ctx.declarations) {
          const nameTok = tokens[d.nameIndex];
          const name = nameTok.value;
          if (name === '_' || name === 'serialVersionUID') continue;
          if (d.isConstant) {
            if (!RE_CONSTANT.test(name)) {
              ctx.report(nameTok, `Konstanta (static final) '${name}' treba da bude VELIKIM_SLOVIMA, npr. '${toConstantCase(name)}'`);
            }
          } else if (!RE_CAMEL.test(name)) {
            ctx.report(nameTok, `Ime promenljive '${name}' treba da bude camelCase, npr. '${toCamelCase(name)}'`);
          }
        }

        // e) Paket: samo mala slova (com.firma.projekat)
        for (let i = 0; i < tokens.length; i++) {
          if (tokens[i].value !== 'package' || a.kindOf[i] !== 'top') continue;
          for (let k = i + 1; k < tokens.length && tokens[k].value !== ';'; k++) {
            if (tokens[k].type === 'identifier' && !RE_PACKAGE_PART.test(tokens[k].value)) {
              ctx.report(tokens[k], `Deo imena paketa '${tokens[k].value}' treba da bude malim slovima`);
            }
          }
        }
      },
    },

    {
      id: 'style/braces',
      severity: Severity.INFO,
      title: 'Vitičaste zagrade oko tela',
      description: 'if (x) naredba; bez { } lako dovodi do grešaka kada se doda druga naredba.',
      check(ctx) {
        const { tokens, analysis: a } = ctx;
        for (let i = 0; i < tokens.length - 1; i++) {
          const t = tokens[i];
          if (t.type !== 'keyword') continue;
          if (t.value === 'if' || t.value === 'for' || t.value === 'while') {
            if (tokens[i + 1].value !== '(') continue;
            const close = a.match[i + 1];
            const body = close > 0 ? tokens[close + 1] : null;
            if (!body || body.value === '{' || body.value === ';') continue;
            if (t.value === 'while' && isDoWhile(tokens, i, a)) continue;
            ctx.report(t, `Telo naredbe '${t.value}' nije u { } — preporuka je da se zagrade uvek pišu`);
          } else if (t.value === 'else') {
            const body = tokens[i + 1];
            if (body.value !== '{' && body.value !== 'if') {
              ctx.report(t, "Telo naredbe 'else' nije u { } — preporuka je da se zagrade uvek pišu");
            }
          }
        }
      },
    },

    {
      id: 'style/line-length',
      severity: Severity.INFO,
      title: 'Dužina linije',
      description: 'Predugačke linije su teške za čitanje (pogotovo na projektoru!).',
      check(ctx) {
        ctx.lines.forEach((text, idx) => {
          if (text.length > ctx.maxLineLength) {
            ctx.report(
              { startLineNumber: idx + 1, startColumn: ctx.maxLineLength + 1, endLineNumber: idx + 1, endColumn: text.length + 1 },
              `Linija ima ${text.length} znakova (preporuka: najviše ${ctx.maxLineLength})`,
            );
          }
        });
      },
    },

    {
      id: 'style/todo',
      severity: Severity.INFO,
      title: 'TODO / FIXME komentari',
      description: 'Ističe zadatke ostavljene u komentarima, kao VS Code ekstenzije za TODO.',
      check(ctx) {
        const re = /\b(TODO|FIXME|XXX)\b:?\s*(.*)/;
        for (const c of ctx.comments) {
          const m = re.exec(c.value);
          if (!m) continue;
          // Pozicija pogotka unutar (možda višelinijskog) komentara.
          const before = c.value.slice(0, m.index);
          const nl = before.lastIndexOf('\n');
          const lineNo = c.line + (before.match(/\n/g) || []).length;
          const colNo = nl === -1 ? c.column + m.index : m.index - nl;
          const text = m[2].replace(/\*\/\s*$/, '').split(/\r?\n/)[0].trim();
          ctx.report(
            { startLineNumber: lineNo, startColumn: colNo, endLineNumber: lineNo, endColumn: colNo + m[1].length },
            `${m[1]}: ${text || '(bez opisa)'}`,
          );
        }
      },
    },
  ];

  // ==========================================================================
  // 5. GLAVNA FUNKCIJA
  // ==========================================================================

  /**
   * Lintuje Java kod.
   *
   * @param {string} source            Java izvorni kod
   * @param {object} [options]
   * @param {string|null} [options.fileName]       npr. 'Main.java' (null = nesačuvan fajl)
   * @param {number} [options.maxLineLength]       podrazumevano 120
   * @param {string[]} [options.disabledRules]     id-jevi pravila koja se preskaču
   * @returns {{ diagnostics: object[], durationMs: number, tokenCount: number }}
   */
  function lintJava(source, options = {}) {
    const startedAt = now();
    const { tokens, comments, errors } = tokenize(source);
    const analysis = analyze(tokens);
    const diagnostics = [...errors];
    const disabled = new Set(options.disabledRules || []);
    let currentRule = null;

    const ctx = {
      source,
      tokens,
      comments,
      analysis,
      lines: source.split(/\r\n|\r|\n/),
      fileName: options.fileName || null,
      maxLineLength: options.maxLineLength || DEFAULT_MAX_LINE_LENGTH,
      declarations: collectVariableDeclarations(tokens, analysis),
      /**
       * @param target  token, {start: token, end: token} ili gotov opseg
       *                {startLineNumber, startColumn, endLineNumber, endColumn}
       */
      report(target, message, extra = {}) {
        let range;
        if (target.startLineNumber) range = target;
        else if (target.start && target.end && target.start.line) {
          range = {
            startLineNumber: target.start.line,
            startColumn: target.start.column,
            endLineNumber: target.end.endLine,
            endColumn: target.end.endColumn,
          };
        } else {
          range = {
            startLineNumber: target.line,
            startColumn: target.column,
            endLineNumber: target.endLine,
            endColumn: target.endColumn,
          };
        }
        diagnostics.push({
          ruleId: currentRule.id,
          severity: extra.severity || currentRule.severity,
          message,
          ...range,
          ...(extra.tags ? { tags: extra.tags } : {}),
        });
      },
    };

    // Ako tokenizer nije uspeo (nezatvoren string/komentar), strukturna pravila
    // bi dala gomilu posledičnih grešaka — tada prijavljujemo samo uzrok.
    const tokenizerFailed = errors.length > 0;

    for (const rule of RULES) {
      if (disabled.has(rule.id)) continue;
      if (tokenizerFailed && (rule.id === 'syntax/semicolon' || rule.id === 'syntax/brackets')) continue;
      currentRule = rule;
      try {
        rule.check(ctx);
      } catch (err) {
        // Bag u jednom pravilu ne sme da obori ceo linter (i editor sa njim).
        if (typeof console !== 'undefined') console.warn(`[java-linter] pravilo ${rule.id} je palo:`, err);
      }
    }

    // Uklanjamo duplikate i sortiramo po poziciji (lepše u panelu Problemi).
    const seen = new Set();
    const unique = diagnostics.filter((d) => {
      const key = `${d.ruleId}|${d.startLineNumber}:${d.startColumn}|${d.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    unique.sort((x, y) => x.startLineNumber - y.startLineNumber || x.startColumn - y.startColumn);

    return { diagnostics: unique, durationMs: now() - startedAt, tokenCount: tokens.length };
  }

  function now() {
    return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  }

  // ==========================================================================
  // 6. IZVOZ (radi i u pregledaču i u Node-u)
  // ==========================================================================
  //
  // NAMERNO bez UMD obrasca ("if (typeof define === 'function' && define.amd)"):
  // Monaco učitava svoj AMD loader koji definiše globalno `define`, pa bi UMD
  // fajl pokušao da se registruje kao anonimni AMD modul i loader bi prijavio
  // grešku. Zato proveravamo samo `module` (Node) i inače koristimo globalni objekat.
  const api = {
    lintJava,
    tokenize,
    analyze,
    collectVariableDeclarations,
    isTypeEnd,
    keywords: [...KEYWORDS],
    RULES: RULES.map(({ id, severity, title, description }) => ({ id, severity, title, description })),
    Severity,
    Tag,
    DEFAULT_MAX_LINE_LENGTH,
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.JavaLinter = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);

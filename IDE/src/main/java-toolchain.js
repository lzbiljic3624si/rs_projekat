/**
 * ============================================================================
 *  java-toolchain.js — pronalaženje JDK-a, kompajliranje (javac) i pokretanje
 * ============================================================================
 *
 *  Ovaj modul radi u MAIN procesu (Node.js), jer samo on sme da pokreće
 *  druge programe. Renderer (stranica sa editorom) ga koristi preko IPC-a.
 *
 *  NAMERNO NE ZAVISI OD ELECTRONA: koristi samo Node module (child_process,
 *  fs, path, os). Zato ga testiramo običnim Node testovima sa pravim JDK-om
 *  (test/java-toolchain.test.js) — bez pokretanja cele aplikacije.
 *
 *  TOK ZA F5 (pokretanje):
 *    1. javac  -d <privremeni folder> -sourcepath <koren> Main.java
 *    2. java   -cp <privremeni folder> paket.Main
 *    3. stdout/stderr se šalju rendereru u "paketima" (batch), stdin ide nazad.
 *
 *  ZAMKE KOJE OVDE REŠAVAMO (sve se dešavaju na stvarnim Windows laboratorijama):
 *    - java se uzima iz ISTOG bin foldera kao javac. "java" na PATH-u je često
 *      Oracle "javapath" prečica ka starom JRE-u -> UnsupportedClassVersionError.
 *    - Bez shell-a (shell: false): Stop tada ubija baš java.exe, a ne cmd.exe.
 *    - windowsHide: true — bez toga Windows na trenutak otvori crni prozor konzole.
 *    - UTF-8 svuda: Windows inače koristi Cp1250 i "Đorđe" postaje "?or?e".
 *    - Beskonačna petlja sa println bi zatrpala IPC i "zamrzla" UI — zato
 *      šaljemo izlaz u paketima na ~40 ms i imamo gornju granicu izlaza.
 *    - Fajl sa "package rs.vezbe;" mora da se pokrene kao rs.vezbe.Main, uz
 *      -sourcepath na koren paketa (da bi se našle i ostale klase iz paketa).
 */
'use strict';

const { spawn } = require('node:child_process');
const { stopTree } = require('./process-tree');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { parseJavacOutput } = require('./javac-output-parser');

const IS_WINDOWS = process.platform === 'win32';
const EXE = IS_WINDOWS ? '.exe' : '';

/** JVM opcije koje forsiraju UTF-8 za čitanje i za izlaz (stari i novi JDK-ovi). */
const UTF8_JVM_OPTIONS = [
  '-Dfile.encoding=UTF-8', // JDK <= 17: podrazumevani charset (i za System.out kad nije konzola)
  '-Dstdout.encoding=UTF-8', // JDK 19+: kodiranje System.out
  '-Dstderr.encoding=UTF-8', // JDK 19+: kodiranje System.err
  '-Dsun.stdout.encoding=UTF-8', // stariji JDK-ovi na Windows-u
  '-Dsun.stderr.encoding=UTF-8',
];

/**
 * javac je i sam Java program — opcije za NJEGOV JVM se prosleđuju sa "-J".
 * user.language=en: poruke na engleskom, jer ih parser prepoznaje po rečima
 * "error"/"warning" (na nemačkom Windows-u bi pisalo "Fehler").
 */
const JAVAC_JVM_OPTIONS = ['-J-Duser.language=en', '-J-Duser.country=US', ...UTF8_JVM_OPTIONS.map((o) => '-J' + o)];

/** Gornja granica izlaza programa (zaštita od beskonačne petlje sa println). */
const MAX_OUTPUT_CHARS = 2_000_000;
/** Koliko često (ms) šaljemo prikupljeni izlaz rendereru. */
const OUTPUT_BATCH_MS = 40;
/** JVM ispisuje ove linije kad postoji JAVA_TOOL_OPTIONS — za studente su šum. */
const PICKED_UP_RE = /^Picked up [A-Z_]+:.*(\r?\n|$)/gm;

// ---------------------------------------------------------------------------
// Pomoćne funkcije (izvezene radi testiranja)
// ---------------------------------------------------------------------------

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Traži izvršni fajl na PATH-u (isto što radi "where"/"which", ali u čistom Node-u). */
function findOnPath(command, env = process.env) {
  const raw = env.PATH || env.Path || '';
  for (let dir of raw.split(path.delimiter)) {
    dir = dir.trim().replace(/^"(.*)"$/, '$1'); // Windows PATH ume da ima navodnike
    if (!dir) continue;
    const candidate = path.join(dir, command + EXE);
    if (isFile(candidate)) return candidate;
  }
  return null;
}

/** Uklanja komentare i sadržaj stringova, da regex ne bi "video" kod u njima. */
function stripCommentsAndStrings(source) {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (m) =>
    m.startsWith('/') ? ' ' : '""',
  );
}

/** "package rs.vezbe;" -> "rs.vezbe" (ili null ako paketa nema). */
function detectPackage(source) {
  const m = /^\s*package\s+([\p{L}_$][\p{L}\p{N}_$]*(?:\s*\.\s*[\p{L}_$][\p{L}\p{N}_$]*)*)\s*;/mu.exec(
    stripCommentsAndStrings(source),
  );
  return m ? m[1].replace(/\s+/g, '') : null;
}

/**
 * Koju klasu pokrećemo? Prednost ima klasa koja se zove kao fajl (Main.java -> Main),
 * inače prva deklarisana. Ako nema nijedne (JDK 25 "compact source file" sa samo
 * "void main()"), JVM klasu imenuje po fajlu — pa vraćamo ime fajla.
 */
function detectMainClass(source, baseName) {
  const clean = stripCommentsAndStrings(source);
  const names = [...clean.matchAll(/\b(?:class|interface|enum|record)\s+([\p{L}_$][\p{L}\p{N}_$]*)/gu)].map((m) => m[1]);
  if (names.includes(baseName)) return baseName;
  return names[0] || baseName;
}

/**
 * Koren izvornog koda ("source root"): za C:\proj\src\rs\vezbe\Main.java
 * sa "package rs.vezbe;" koren je C:\proj\src. Ako folderi ne odgovaraju
 * paketu, koristimo folder fajla (javac i dalje radi za taj jedan fajl).
 */
function findSourceRoot(file, pkg) {
  const dir = path.dirname(path.resolve(file));
  if (!pkg) return dir;
  const suffix = path.sep + pkg.split('.').join(path.sep);
  const same = IS_WINDOWS ? dir.toLowerCase().endsWith(suffix.toLowerCase()) : dir.endsWith(suffix);
  return same ? dir.slice(0, dir.length - suffix.length) || path.parse(dir).root : dir;
}

/**
 * Filter za stderr programa koji uklanja "Picked up JAVA_TOOL_OPTIONS: ..." linije.
 * JVM ih ispisuje PRVE, ali duga linija može da stigne podeljena u više delova
 * (chunk-ova) — zato filter skuplja tekst do kraja reda pre nego što odluči.
 * Čim stigne prva "prava" linija, filter se isključuje i dalje sve propušta.
 */
function createPickedUpFilter() {
  const PREFIX = 'Picked up ';
  let active = true;
  let pending = '';
  return {
    push(text) {
      if (!active) return text;
      pending += text;
      let out = '';
      for (;;) {
        const newline = pending.indexOf('\n');
        if (newline === -1) {
          // Nedovršen red: ako ne može da postane "Picked up ...", propuštamo ga.
          if (!pending.startsWith(PREFIX) && !PREFIX.startsWith(pending)) {
            out += pending;
            pending = '';
            active = false;
          }
          return out;
        }
        const line = pending.slice(0, newline + 1);
        pending = pending.slice(newline + 1);
        if (!/^Picked up [A-Z_]+:/.test(line)) {
          out += line + pending;
          pending = '';
          active = false;
          return out;
        }
      }
    },
    /** Na kraju procesa: vraća ostatak koji nije "Picked up" linija. */
    flush() {
      const rest = active && !pending.startsWith(PREFIX) ? pending : '';
      pending = '';
      return rest;
    },
  };
}

/** Komanda u obliku za prikaz u panelu Izlaz (da F5 ne bude "magija"). */
function formatCommand(exe, args) {
  const shown = args.filter((a) => !a.startsWith('-J') && !a.startsWith('-Dsun.') && !/^-D(std|file)/.test(a));
  return [path.basename(exe, EXE), ...shown].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ');
}

/**
 * Pokreće proces i čeka da se završi. Vraća { code, stdout, stderr, aborted }.
 * Nikad ne baca grešku za neuspešan izlazni kod — to je normalna situacija
 * (javac vraća 1 kad u kodu ima grešaka).
 */
function runToCompletion(exe, args, { cwd, timeoutMs = 60_000, signal } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, ...result });
    };
    let child;
    try {
      child = spawn(exe, args, { cwd, windowsHide: true, signal });
    } catch (err) {
      done({ code: null, error: err.message });
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      done({ code: null, error: `Proces je prekinut posle ${timeoutMs / 1000} s` });
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => done({ code: null, aborted: err.name === 'AbortError', error: err.message }));
    child.on('close', (code) => done({ code }));
  });
}

// ---------------------------------------------------------------------------
// Glavna klasa
// ---------------------------------------------------------------------------

class JavaToolchain {
  /**
   * @param {object} [options]
   * @param {object} [options.env]  promenljive okruženja (u testovima možemo da podmetnemo svoje)
   */
  constructor({ env = process.env } = {}) {
    this.env = env;
    this.info = null; // keš rezultata detect()
    this.current = null; // program koji se trenutno izvršava (F5)
    this.runCounter = 0;
    this.checks = new Map(); // fajl -> AbortController tekuće provere (javac na :w)
  }

  /**
   * Pronalazi JDK: prvo JAVA_HOME, pa PATH. Proverava da li javac stvarno
   * radi ("javac -version") i da li pored njega postoji java.
   * @returns {Promise<{available:boolean, javac?:string, java?:string, version?:string, major?:number, source?:string, reason?:string}>}
   */
  async detect({ refresh = false } = {}) {
    if (this.info && !refresh) return this.info;
    const candidates = [];
    if (this.env.JAVA_HOME) {
      candidates.push({ javac: path.join(this.env.JAVA_HOME, 'bin', 'javac' + EXE), source: 'JAVA_HOME' });
    }
    const onPath = findOnPath('javac', this.env);
    if (onPath) candidates.push({ javac: onPath, source: 'PATH' });

    for (const candidate of candidates) {
      if (!isFile(candidate.javac)) continue;
      // realpath: /usr/bin/javac je obično link ka pravom JDK-u; java tražimo PORED pravog javac-a.
      let real = candidate.javac;
      try {
        real = fs.realpathSync(candidate.javac);
      } catch {
        /* ostaje originalna putanja */
      }
      const java = path.join(path.dirname(real), 'java' + EXE);
      if (!isFile(java)) continue;
      const result = await runToCompletion(real, ['-version'], { timeoutMs: 20_000 });
      const m = /javac\s+([\w.+-]+)/.exec(`${result.stdout}\n${result.stderr}`);
      if (!m) continue;
      const version = m[1];
      const major = version.startsWith('1.') ? Number(version.split('.')[1]) : Number.parseInt(version, 10);
      this.info = { available: true, javac: real, java, version, major, source: candidate.source };
      return this.info;
    }
    this.info = {
      available: false,
      reason: this.env.JAVA_HOME
        ? `JAVA_HOME (${this.env.JAVA_HOME}) ne sadrži ispravan JDK (bin/javac).`
        : 'javac nije pronađen ni u JAVA_HOME ni na PATH-u. Instalirajte JDK 17+ (npr. Eclipse Temurin).',
    };
    return this.info;
  }

  /**
   * Kompajlira jedan SAČUVAN fajl. Koristi se za proveru na :w i kao prvi korak F5.
   * @param {object} p
   * @param {string} p.file             apsolutna putanja .java fajla
   * @param {string} p.outDir           gde javac piše .class fajlove
   * @param {boolean} [p.emitDependencies=true]  false = ne pravi .class za ostale fajlove (brže, za proveru)
   * @param {AbortSignal} [p.signal]
   */
  async compile({ file, outDir, emitDependencies = true, signal, debug = false }) {
    const info = await this.detect();
    if (!info.available) return { available: false, reason: info.reason };

    const source = await fsp.readFile(file, 'utf8');
    const pkg = detectPackage(source);
    const root = findSourceRoot(file, pkg);
    const args = [
      ...JAVAC_JVM_OPTIONS,
      '-encoding', 'UTF-8',
      '-Xlint:all,-serial,-processing', // sva upozorenja osim dva koja studente samo zbunjuju
      '-Xmaxerrs', '100',
      '-proc:none', // bez annotation processing-a (brže, bez dodatnih upozorenja)
      ...(debug ? ['-g'] : []),
      `-implicit:${emitDependencies ? 'class' : 'none'}`,
      // Relativne putanje (cwd = koren): Windows prosleđuje argumente Javi u
      // "ANSI" kodnoj strani, pa bi putanja sa č/ć na engleskom Windows-u pukla.
      '-sourcepath', '.',
      '-d', outDir,
      path.relative(root, file), // relativna putanja = kraće poruke
    ];
    const started = Date.now();
    const result = await runToCompletion(info.javac, args, { cwd: root, signal });
    const { diagnostics, other } = parseJavacOutput(result.stderr + result.stdout, { cwd: root });
    return {
      available: true,
      ok: result.code === 0,
      aborted: !!result.aborted,
      exitCode: result.code,
      diagnostics,
      other,
      // Ako javac nije uspeo, a parser nije prepoznao nijednu poruku, renderer
      // prikazuje sirov izlaz — bolje "ružna" poruka nego tišina.
      raw: result.code === 0 ? '' : (result.error ? result.error + '\n' : '') + result.stderr.replace(PICKED_UP_RE, ''),
      command: formatCommand(info.javac, args),
      packageName: pkg,
      sourceRoot: root,
      durationMs: Date.now() - started,
    };
  }

  /**
   * Provera sačuvanog fajla kompajlerom (poziva se na :w / Ctrl+S).
   * Ako za isti fajl već teče provera, stara se prekida — važi samo najnoviji rezultat.
   */
  async check(file) {
    if (!/\.java$/i.test(file)) return { available: true, skipped: true, diagnostics: [], other: [] };
    this.checks.get(file)?.abort();
    const controller = new AbortController();
    this.checks.set(file, controller);
    const outDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vimkod-check-'));
    try {
      return await this.compile({ file, outDir, emitDependencies: false, signal: controller.signal });
    } finally {
      if (this.checks.get(file) === controller) this.checks.delete(file);
      fsp.rm(outDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * F5: kompajlira i pokreće program. Događaje šalje preko onEvent:
   *   {type:'phase', phase:'compile'|'run', command}
   *   {type:'compiled', ok, diagnostics, other, raw, durationMs}
   *   {type:'output', segments:[{stream:'stdout'|'stderr', text}]}
   *   {type:'notice', text}            (poruke same aplikacije, npr. "izlaz je prevelik")
   *   {type:'exit', phase, code, signal, durationMs}
   * @returns {number} runId — renderer po njemu odbacuje događaje starih pokretanja
   */
  run(file, onEvent, breakpoints = null) {
    this.stop(); // samo jedan program istovremeno
    const runId = ++this.runCounter;
    const controller = new AbortController();
    const debug = Array.isArray(breakpoints);
    const state = { runId, controller, child: null, outDir: null, stopped: false, debug };
    this.current = state;
    const emit = (event) => {
      try {
        onEvent({ runId, ...event });
      } catch {
        /* prozor je možda zatvoren — ignorišemo */
      }
    };

    (async () => {
      try {
        const info = await this.detect();
        controller.signal.throwIfAborted();
        if (!info.available) {
          emit({ type: 'notice', level: 'error', text: `JDK nije pronađen: ${info.reason}` });
          emit({ type: 'exit', phase: 'compile', code: null });
          return;
        }
        state.outDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vimkod-run-'));
        controller.signal.throwIfAborted();

        // --- 1) Kompajliranje -------------------------------------------------
        emit({ type: 'phase', phase: 'compile', command: `javac ${path.basename(file)}` });
        const compiled = await this.compile({ file, outDir: state.outDir, signal: controller.signal, debug });
        if (state.stopped) {
          // Stop je pritisnut dok je javac radio — i tada javljamo kraj, da UI ne ostane u stanju "radi".
          emit({ type: 'exit', phase: 'compile', code: null, stopped: true });
          this.#cleanup(state);
          return;
        }
        emit({
          type: 'compiled',
          ok: compiled.ok,
          diagnostics: compiled.diagnostics,
          other: compiled.other,
          raw: compiled.raw,
          command: compiled.command,
          durationMs: compiled.durationMs,
        });
        if (!compiled.ok) {
          emit({ type: 'exit', phase: 'compile', code: compiled.exitCode });
          this.#cleanup(state);
          return;
        }

        // --- 2) Pokretanje ----------------------------------------------------
        const source = await fsp.readFile(file, 'utf8');
        controller.signal.throwIfAborted();
        const className = detectMainClass(source, path.basename(file, path.extname(file)));
        const fqcn = compiled.packageName ? `${compiled.packageName}.${className}` : className;
        const executable = debug ? path.join(path.dirname(info.java), IS_WINDOWS ? 'jdb.exe' : 'jdb') : info.java;
        const args = debug ? ['-sourcepath', compiled.sourceRoot, '-classpath', state.outDir, fqcn]
          : [...UTF8_JVM_OPTIONS, '-cp', state.outDir, fqcn];
        emit({ type: 'phase', phase: 'run', command: `${debug ? 'jdb' : 'java'} -cp <privremeni folder> ${fqcn}` });

        const started = Date.now();
        const child = spawn(executable, args, {
          cwd: path.dirname(file), // relativne putanje u programu (new File("ulaz.txt")) važe pored izvornog fajla
          windowsHide: true,
          detached: debug && !IS_WINDOWS,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        state.child = child;
        child.stdout.setEncoding('utf8'); // StringDecoder ispravno spaja UTF-8 znakove podeljene između paketa
        child.stderr.setEncoding('utf8');
        child.stdin.on('error', () => {}); // EPIPE ako program već završi — nije greška aplikacije

        // --- Slanje izlaza u paketima ----------------------------------------
        let queue = [];
        let timer = null;
        let total = 0;
        let truncated = false;
        const stderrFilter = createPickedUpFilter();
        const flush = () => {
          clearTimeout(timer);
          timer = null;
          if (queue.length) emit({ type: 'output', segments: queue });
          queue = [];
        };
        const push = (stream, text, alreadyFiltered = false) => {
          if (truncated) return;
          if (stream === 'stderr' && !alreadyFiltered) text = stderrFilter.push(text);
          if (!text) return;
          total += text.length;
          if (total > MAX_OUTPUT_CHARS) {
            truncated = true;
            flush();
            emit({ type: 'notice', level: 'warning', text: 'Program je ispisao previše teksta (beskonačna petlja?) i zaustavljen je.' });
            if (debug) stopTree(child);
            else child.kill();
            return;
          }
          const last = queue[queue.length - 1];
          if (last && last.stream === stream) last.text += text;
          else queue.push({ stream, text });
          if (!timer) timer = setTimeout(flush, OUTPUT_BATCH_MS);
        };
        let debuggerOutput = '';
        child.stdout.on('data', (text) => {
          push('stdout', text);
          if (!debug) return;
          const lines = (debuggerOutput + text).split(/\r?\n/);
          debuggerOutput = lines.pop().slice(-4096);
          for (const line of lines) {
            const pause = /(?:Breakpoint hit|Step completed):.*?, ([^\s(]+)\(.*?line=(\d+)/.exec(line);
            if (pause && (pause[1].startsWith(fqcn + '.') || pause[1].startsWith(fqcn + '$'))) {
              emit({ type: 'debug-paused', file, line: Number(pause[2]) });
            }
          }
        });
        if (debug) child.stdin.write([...new Set(breakpoints)].map((line) => `stop at ${fqcn}:${line}\n`).join('') + 'run\n');
        child.stderr.on('data', (t) => push('stderr', t));
        child.on('error', (err) => {
          flush();
          emit({ type: 'notice', level: 'error', text: `Pokretanje nije uspelo: ${err.message}` });
        });
        child.on('close', (code, signal) => {
          push('stderr', stderrFilter.flush(), true);
          flush();
          emit({ type: 'exit', phase: 'run', code, signal, stopped: state.stopped, durationMs: Date.now() - started });
          this.#cleanup(state);
        });
      } catch (err) {
        if (!state.stopped) emit({ type: 'notice', level: 'error', text: err.message });
        emit({ type: 'exit', phase: 'compile', code: null, stopped: state.stopped });
        this.#cleanup(state);
      }
    })();

    return runId;
  }

  /** Šalje tekst na standardni ulaz programa (npr. odgovor za Scanner). */
  writeStdin(text) {
    const child = this.current && this.current.child;
    if (child && child.stdin.writable) child.stdin.write(text);
  }

  /** Zatvara standardni ulaz (EOF) — za programe koji čitaju "dok ima ulaza". */
  closeStdin() {
    const child = this.current && this.current.child;
    if (child && child.stdin.writable) child.stdin.end();
  }

  /** Zaustavlja program (ili kompajliranje) koji je u toku. */
  stop() {
    const state = this.current;
    if (!state) return false;
    state.stopped = true;
    state.controller.abort();
    if (state.child && state.child.exitCode === null) {
      if (state.debug) stopTree(state.child);
      else state.child.kill();
    }
    return true;
  }

  /** Poziva se pri zatvaranju aplikacije. */
  dispose() {
    this.stop();
    for (const controller of this.checks.values()) controller.abort();
  }

  #cleanup(state) {
    if (this.current === state) this.current = null;
    if (state.outDir) fsp.rm(state.outDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = {
  JavaToolchain,
  // izvoz pomoćnih funkcija za testove
  detectPackage,
  detectMainClass,
  findSourceRoot,
  findOnPath,
  stripCommentsAndStrings,
  formatCommand,
  createPickedUpFilter,
  UTF8_JVM_OPTIONS,
};

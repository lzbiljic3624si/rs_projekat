/**
 * Testovi za src/main/java-toolchain.js — sa PRAVIM JDK-om.
 *
 * Ovo je najvažniji test pre časa: proverava ceo tok iza F5 dugmeta
 * (javac -> java, izlaz, unos preko stdin-a, Stop, č/ć/đ) bez pokretanja
 * Electron aplikacije. Ako JDK nije instaliran, testovi se preskaču.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  JavaToolchain,
  detectPackage,
  detectMainClass,
  findSourceRoot,
  stripCommentsAndStrings,
} = require('../src/main/java-toolchain.js');

const toolchain = new JavaToolchain();

/** Pravi privremeni folder sa datim fajlovima: { 'rs/vezbe/Main.java': '...' }. */
function makeProject(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vimkod-test-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, 'utf8');
  }
  return dir;
}

/** Pokreće program i skuplja sve događaje dok ne stigne 'exit'. */
function runAndCollect(file, { stdin, onStart, onPause, breakpoints, timeoutMs = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    const events = [];
    const timer = setTimeout(() => {
      toolchain.stop();
      reject(new Error('Program se nije završio na vreme'));
    }, timeoutMs);
    toolchain.run(file, (event) => {
      events.push(event);
      if (event.type === 'debug-paused') onPause?.(event);
      if (event.type === 'phase' && event.phase === 'run') {
        if (stdin) setTimeout(() => toolchain.writeStdin(stdin), 300);
        if (onStart) onStart();
      }
      if (event.type === 'exit') {
        clearTimeout(timer);
        const output = events
          .filter((e) => e.type === 'output')
          .flatMap((e) => e.segments)
          .reduce((acc, s) => {
            acc[s.stream] += s.text;
            return acc;
          }, { stdout: '', stderr: '' });
        resolve({ events, exit: event, ...output });
      }
    }, breakpoints);
  });
}

async function requireJdk(t) {
  const info = await toolchain.detect();
  if (!info.available) t.skip(`JDK nije pronađen: ${info.reason}`);
  return info.available;
}

// ---------------------------------------------------------------------------
// Pomoćne funkcije
// ---------------------------------------------------------------------------
test('detectPackage ignoriše komentare i razmake', () => {
  assert.equal(detectPackage('/* package lazni; */\npackage rs . vezbe ;\nclass A {}'), 'rs.vezbe');
  assert.equal(detectPackage('class A {}'), null);
});

test('detectMainClass: prednost ima klasa koja se zove kao fajl', () => {
  assert.equal(detectMainClass('class Pomocna {}\npublic class Main {}', 'Main'), 'Main');
  assert.equal(detectMainClass('class Prva {} class Druga {}', 'Nesto'), 'Prva');
  assert.equal(detectMainClass('// class Lazna\nvoid main() {}', 'Kompakt'), 'Kompakt');
});

test('stripCommentsAndStrings ne "vidi" kod u stringovima', () => {
  assert.ok(!stripCommentsAndStrings('String s = "class X";').includes('class X'));
});

test('findSourceRoot: koren paketa', () => {
  const file = path.join(os.tmpdir(), 'proj', 'src', 'rs', 'vezbe', 'Main.java');
  assert.equal(findSourceRoot(file, 'rs.vezbe'), path.join(os.tmpdir(), 'proj', 'src'));
  assert.equal(findSourceRoot(file, null), path.dirname(file));
  assert.equal(findSourceRoot(file, 'drugi.paket'), path.dirname(file)); // folder ne odgovara paketu
});

test('detect: nepostojeći JAVA_HOME i prazan PATH -> jasna poruka', async () => {
  const tc = new JavaToolchain({ env: { JAVA_HOME: path.join(os.tmpdir(), 'nema-jdk'), PATH: '' } });
  const info = await tc.detect();
  assert.equal(info.available, false);
  assert.match(info.reason, /JAVA_HOME/);
});

test('jdb zaustavlja program na tački prekida i prikazuje lokalne promenljive', async (t) => {
  if (!(await requireJdk(t))) return;
  const dir = makeProject({ 'Main.java': 'public class Main {\npublic static void main(String[] args) {\nint broj = 42;\nSystem.out.println(broj);\n}\n}\n' });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { stdout, events } = await runAndCollect(path.join(dir, 'Main.java'), {
    breakpoints: [4], onPause: () => toolchain.writeStdin('locals\ncont\n'),
  });
  assert.ok(events.some((event) => event.type === 'debug-paused' && event.line === 4), stdout);
  assert.match(stdout, /broj\s*=\s*42/);
});

// ---------------------------------------------------------------------------
// Sa pravim JDK-om
// ---------------------------------------------------------------------------
test('detect pronalazi javac i java iz istog JDK-a', async (t) => {
  if (!(await requireJdk(t))) return;
  const info = await toolchain.detect();
  assert.ok(fs.existsSync(info.javac));
  assert.ok(fs.existsSync(info.java));
  assert.equal(path.dirname(info.javac), path.dirname(info.java));
  assert.ok(info.major >= 8, `verzija: ${info.version}`);
});

test('check: greške kompajlera sa tačnom linijom i kolonom', async (t) => {
  if (!(await requireJdk(t))) return;
  const dir = makeProject({
    'Main.java': 'public class Main {\n    public static void main(String[] args) {\n        int x = nepoznato;\n    }\n}\n',
  });
  const result = await toolchain.check(path.join(dir, 'Main.java'));
  assert.equal(result.ok, false);
  assert.equal(result.diagnostics.length, 1);
  const [d] = result.diagnostics;
  assert.equal(d.file, path.join(dir, 'Main.java'));
  assert.equal(d.line, 3);
  assert.equal(d.column, 17);
  assert.equal(d.severity, 'error');
});

test('check: ispravan fajl nema dijagnostika i ne ostavlja .class fajlove', async (t) => {
  if (!(await requireJdk(t))) return;
  const dir = makeProject({ 'Ok.java': 'public class Ok { }\n' });
  const result = await toolchain.check(path.join(dir, 'Ok.java'));
  assert.equal(result.ok, true);
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(fs.readdirSync(dir), ['Ok.java']);
});

test('run: srpska slova (UTF-8) u izlazu', async (t) => {
  if (!(await requireJdk(t))) return;
  const dir = makeProject({
    'Pozdrav.java': 'public class Pozdrav {\n  public static void main(String[] a) {\n    System.out.println("Zdravo, Đorđe! čćžšđ ČĆŽŠĐ");\n  }\n}\n',
  });
  const r = await runAndCollect(path.join(dir, 'Pozdrav.java'));
  assert.equal(r.exit.code, 0);
  assert.equal(r.stdout.trim(), 'Zdravo, Đorđe! čćžšđ ČĆŽŠĐ');
  // Na nekim računarima JVM prvo ispiše "Picked up JAVA_TOOL_OPTIONS: ..." — to mora biti filtrirano.
  assert.equal(r.stderr, '', 'stderr treba da bude prazan');
});

test('run: unos preko stdin-a (Scanner)', async (t) => {
  if (!(await requireJdk(t))) return;
  const dir = makeProject({
    'Unos.java': [
      'import java.util.Scanner;',
      'public class Unos {',
      '  public static void main(String[] a) {',
      '    Scanner sc = new Scanner(System.in);',
      '    System.out.print("Ime: ");',
      '    String ime = sc.nextLine();',
      '    System.out.println("Zdravo, " + ime + "!");',
      '  }',
      '}',
    ].join('\n'),
  });
  const r = await runAndCollect(path.join(dir, 'Unos.java'), { stdin: 'Ćirilo\n' });
  assert.equal(r.exit.code, 0);
  assert.equal(r.stdout.replace(/\r\n/g, '\n'), 'Ime: Zdravo, Ćirilo!\n');
});

test('run: paket + druga klasa iz istog paketa (-sourcepath, puno ime klase)', async (t) => {
  if (!(await requireJdk(t))) return;
  const dir = makeProject({
    'src/rs/vezbe/Main.java': 'package rs.vezbe;\npublic class Main {\n  public static void main(String[] a) {\n    System.out.println(Pomocnik.poruka());\n  }\n}\n',
    'src/rs/vezbe/Pomocnik.java': 'package rs.vezbe;\nclass Pomocnik {\n  static String poruka() { return "iz paketa"; }\n}\n',
  });
  const r = await runAndCollect(path.join(dir, 'src', 'rs', 'vezbe', 'Main.java'));
  assert.equal(r.exit.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'iz paketa');
  const phase = r.events.find((e) => e.type === 'phase' && e.phase === 'run');
  assert.match(phase.command, /rs\.vezbe\.Main$/);
});

test('run: greška kompajliranja ne pokreće program', async (t) => {
  if (!(await requireJdk(t))) return;
  const dir = makeProject({ 'Los.java': 'public class Los { void f() { int x = "a"; } }\n' });
  const r = await runAndCollect(path.join(dir, 'Los.java'));
  const compiled = r.events.find((e) => e.type === 'compiled');
  assert.equal(compiled.ok, false);
  assert.equal(compiled.diagnostics[0].severity, 'error');
  assert.equal(r.exit.phase, 'compile');
  assert.ok(!r.events.some((e) => e.type === 'phase' && e.phase === 'run'));
});

test('run: izuzetak u programu ide na stderr, izlazni kod 1', async (t) => {
  if (!(await requireJdk(t))) return;
  const dir = makeProject({ 'Puca.java': 'public class Puca { public static void main(String[] a) { int[] n = new int[1]; n[5] = 1; } }\n' });
  const r = await runAndCollect(path.join(dir, 'Puca.java'));
  assert.equal(r.exit.code, 1);
  assert.match(r.stderr, /ArrayIndexOutOfBoundsException/);
});

test('stop: zaustavlja program koji čeka (beskonačno spavanje)', async (t) => {
  if (!(await requireJdk(t))) return;
  const dir = makeProject({ 'Ceka.java': 'public class Ceka { public static void main(String[] a) throws Exception { Thread.sleep(600000); } }\n' });
  const started = Date.now();
  const r = await runAndCollect(path.join(dir, 'Ceka.java'), { onStart: () => setTimeout(() => toolchain.stop(), 500) });
  assert.equal(r.exit.stopped, true);
  assert.ok(Date.now() - started < 20_000);
});

test('zaštita od poplave izlaza (while(true) println)', async (t) => {
  if (!(await requireJdk(t))) return;
  const dir = makeProject({ 'Poplava.java': 'public class Poplava { public static void main(String[] a) { while (true) System.out.println("xxxxxxxxxxxxxxxxxxxx"); } }\n' });
  const r = await runAndCollect(path.join(dir, 'Poplava.java'), { timeoutMs: 60_000 });
  assert.ok(r.events.some((e) => e.type === 'notice' && /previše teksta/.test(e.text)));
  // Izlaz stiže u paketima (manje IPC poruka nego linija)
  const outputEvents = r.events.filter((e) => e.type === 'output').length;
  assert.ok(outputEvents < 2_000, `previše IPC poruka: ${outputEvents}`);
});

test('filter "Picked up ..." linija radi i kad duga linija stigne u delovima', () => {
  const { createPickedUpFilter } = require('../src/main/java-toolchain.js');
  const f = createPickedUpFilter();
  const chunks = [
    'Picked up JAVA_TOOL_OPTIONS: -Da=1 -Db=2 -Dveoma.duga.lin',
    'ija=3\nPicked up _JAVA_OPTIONS: -Xmx1g\nExcep',
    'tion in thread "main"\n\tat Main.main(Main.java:3)\n',
  ];
  const out = chunks.map((c) => f.push(c)).join('') + f.flush();
  assert.equal(out, 'Exception in thread "main"\n\tat Main.main(Main.java:3)\n');
  // posle prve "prave" linije filter sve propušta, i linije koje liče na "Picked up"
  assert.equal(f.push('Picked up X: y\n'), 'Picked up X: y\n');
});

test('filter ne zadržava običan stderr bez novog reda', () => {
  const { createPickedUpFilter } = require('../src/main/java-toolchain.js');
  const f = createPickedUpFilter();
  assert.equal(f.push('Greška!'), 'Greška!');
  const g = createPickedUpFilter();
  assert.equal(g.push('Pick'), '');
  assert.equal(g.flush(), 'Pick');
});

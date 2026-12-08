/**
 * Testovi za parser javac izlaza (src/main/javac-output-parser.js).
 *
 * Fiksni primeri ispod su KOPIRANI iz stvarnog izlaza javac-a (JDK 21),
 * uključujući Windows varijante (C:\ putanje i \r\n prelome) koje
 * najčešće "polome" naivne regularne izraze.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { parseJavacOutput } = require('../src/main/javac-output-parser.js');

const LINUX_OUTPUT = [
  'Picked up JAVA_TOOL_OPTIONS: -Dfile.encoding=UTF-8',
  'T2.java:7: warning: [rawtypes] found raw type: List',
  '\t\tList raw = new ArrayList();',
  '\t\t^',
  '  missing type arguments for generic class List<E>',
  '  where E is a type-variable:',
  '    E extends Object declared in interface List',
  'T2.java:10: error: cannot find symbol',
  '\t\tint x = undefinedVar + 1;',
  '\t\t        ^',
  '  symbol:   variable undefinedVar',
  '  location: class T2',
  'T2.java:11: error: incompatible types: int cannot be converted to String',
  '\t\tString s = 5;',
  '\t\t           ^',
  '2 errors',
  '1 warning',
  '',
].join('\n');

test('parsira greške i upozorenja sa kolonom iz karete (tabovi = 1 kolona)', () => {
  const { diagnostics, other } = parseJavacOutput(LINUX_OUTPUT);
  assert.equal(diagnostics.length, 3);
  assert.deepEqual(other, []); // "Picked up..." i rezime su preskočeni

  const [raw, symbol, types] = diagnostics;
  assert.equal(raw.severity, 'warning');
  assert.equal(raw.code, 'rawtypes');
  assert.equal(raw.line, 7);
  assert.equal(raw.column, 3);
  assert.match(raw.message, /^found raw type: List\nmissing type arguments/);

  assert.equal(symbol.severity, 'error');
  assert.equal(symbol.line, 10);
  assert.equal(symbol.column, 11); // 2 taba + 8 razmaka -> indeks 10 -> kolona 11
  assert.match(symbol.message, /symbol: {3}variable undefinedVar/);
  assert.match(symbol.message, /→ Nepoznat simbol/);

  assert.equal(types.column, 14);
  assert.match(types.message, /vrednost tipa int ne može da se dodeli tipu String/);
});

test('Windows: C:\\ putanje i \\r\\n prelomi', () => {
  const out = [
    'C:\\Users\\Student\\vezbe\\Main.java:5: error: \';\' expected',
    '        System.out.println("Zdravo")',
    '                                    ^',
    '1 error',
    '',
  ].join('\r\n');
  const { diagnostics } = parseJavacOutput(out);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].file, 'C:\\Users\\Student\\vezbe\\Main.java');
  assert.equal(diagnostics[0].line, 5);
  assert.equal(diagnostics[0].column, 37);
  assert.ok(!diagnostics[0].message.includes('\r'));
  assert.match(diagnostics[0].message, /Očekuje se ';'/);
});

test('relativne putanje se razrešavaju u odnosu na cwd', () => {
  const out = 'rs/vezbe/Main.java:3: error: not a statement\n        x;\n        ^\n';
  const cwd = path.join(path.parse(process.cwd()).root, 'student', 'projekat');
  const { diagnostics } = parseJavacOutput(out, { cwd });
  // path.resolve daje ispravan rezultat i na Windows-u i na Linux-u/macOS-u
  assert.equal(diagnostics[0].file, path.resolve(cwd, 'rs/vezbe/Main.java'));
});

test('poruke bez linije završavaju u "other"', () => {
  const out = 'error: file not found: Nema.java\nUsage: javac <options> <source files>\n1 error\n';
  const { diagnostics, other } = parseJavacOutput(out);
  assert.equal(diagnostics.length, 0);
  assert.deepEqual(other, ['error: file not found: Nema.java', 'Usage: javac <options> <source files>']);
});

test('poruka bez linije koda i karete (kolona ostaje null)', () => {
  const out = 'Main.java:1: warning: [deprecation] Foo in bar has been deprecated\n1 warning\n';
  const { diagnostics } = parseJavacOutput(out);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].column, null);
  assert.equal(diagnostics[0].code, 'deprecation');
});

test('prazan ili nedefinisan izlaz', () => {
  assert.deepEqual(parseJavacOutput(''), { diagnostics: [], other: [] });
  assert.deepEqual(parseJavacOutput(undefined), { diagnostics: [], other: [] });
});

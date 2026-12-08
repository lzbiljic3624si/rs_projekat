/**
 * ============================================================================
 *  javac-output-parser.js — pretvara tekstualni izlaz javac-a u dijagnostike
 * ============================================================================
 *
 *  javac ne vraća JSON — piše poruke za ljude na stderr, u ovom formatu:
 *
 *    C:\vezbe\Main.java:7: error: ';' expected            <- ZAGLAVLJE
 *            System.out.println("x")                       <- linija koda
 *                                   ^                      <- KARETA = kolona
 *      symbol:   variable x                                <- opcioni detalji
 *    1 error                                               <- rezime (preskačemo)
 *
 *  Parser čita red po red i pravi objekte:
 *    { file, line, column, severity, code, message }
 *
 *  ZAMKE KOJE OVDE REŠAVAMO (sve su viđene na stvarnim računarima):
 *    - Windows putanje imaju dvotačku ("C:\..."), pa ne smemo da sečemo po ':'.
 *    - Windows prelomi su "\r\n" — delimo po /\r?\n/, inače '\r' ostaje na kraju.
 *    - Ako je postavljena promenljiva JAVA_TOOL_OPTIONS, JVM prvo ispiše
 *      "Picked up JAVA_TOOL_OPTIONS: ..." — te linije ignorišemo.
 *    - javac čuva TAB znakove u liniji sa karetom, pa je indeks znaka '^'
 *      tačno kolona u originalnoj liniji (svaki tab = 1 kolona, kao u Monacu).
 *
 *  Ovaj modul je čista funkcija (bez Electrona) — testira se u Node-u
 *  (test/javac-output-parser.test.js) na pravom izlazu javac-a.
 */
'use strict';

const path = require('node:path');

// Zaglavlje: <putanja>.java:<linija>: <error|warning|note>: <poruka>
// ".+?" je "lenj" (non-greedy), pa i "C:\a.java\B.java" radi ispravno.
const HEADER_RE = /^(.+?\.java):(\d+): (error|warning|note): (.*)$/;
const CARET_RE = /^[ \t]*\^\s*$/;
const SUMMARY_RE = /^\d+ (errors?|warnings?)$/;
const PICKED_UP_RE = /^Picked up \S+:/;

/**
 * Kratka objašnjenja najčešćih javac poruka, za studente.
 * Originalna (engleska) poruka ostaje prva — po njoj se lako pretražuje web.
 */
const HINTS = [
  [/^'(.+)' expected$/, (m) => `Očekuje se '${m[1]}' na ovom mestu.`],
  [/^cannot find symbol/, () => 'Nepoznat simbol: proverite ime (velika/mala slova) i da li nedostaje import ili deklaracija.'],
  [/^incompatible types: (.+) cannot be converted to (.+)$/, (m) => `Nekompatibilni tipovi: vrednost tipa ${m[1]} ne može da se dodeli tipu ${m[2]}.`],
  [/^incompatible types/, () => 'Nekompatibilni tipovi.'],
  [/^missing return statement/, () => 'Metoda mora da vrati vrednost (return) na svakom putu izvršavanja.'],
  [/^unreachable statement/, () => 'Nedostižan kod — ova naredba se nikada neće izvršiti.'],
  [/^reached end of file while parsing/, () => 'Fajl se završio pre vremena — verovatno nedostaje zatvorena zagrada }.'],
  [/^class, interface, enum, or record expected/, () => 'Kod se nalazi van klase — verovatno postoji višak zagrade }.'],
  [/^variable (\S+) might not have been initialized/, (m) => `Promenljiva ${m[1]} možda nije dobila vrednost pre upotrebe.`],
  [/^variable (\S+) is already defined/, (m) => `Promenljiva ${m[1]} je već deklarisana u ovom opsegu.`],
  [/^not a statement/, () => 'Ovo nije naredba (npr. izraz bez dodele ili poziva).'],
  [/^illegal start of (expression|type)/, () => 'Nepravilan početak izraza — proverite zagrade i ; u prethodnim redovima.'],
  [/^unclosed string literal/, () => 'String nije zatvoren — nedostaje ".'],
  [/^class (\S+) is public, should be declared in a file named (\S+)/, (m) => `Javna klasa ${m[1]} mora biti u fajlu ${m[2]}.`],
  [/^non-static (method|variable) (.+) cannot be referenced from a static context/, () =>
    'Iz statičke metode (npr. main) ne možete direktno koristiti nestatičke članove — napravite objekat ili dodajte static.'],
  [/^unreported exception (\S+); must be caught or declared to be thrown/, (m) =>
    `Proveravani izuzetak ${m[1]} mora da se uhvati (try/catch) ili deklariše (throws).`],
  [/^bad operand types for binary operator/, () => 'Operator ne može da se primeni na ove tipove.'],
  [/^method (\S+) in (class|interface) (\S+) cannot be applied to given types/, (m) =>
    `Pogrešan broj ili tip argumenata u pozivu metode ${m[1]}.`],
  [/^possible lossy conversion from (\S+) to (\S+)/, (m) =>
    `Moguć gubitak podataka pri konverziji iz ${m[1]} u ${m[2]} — potrebna je eksplicitna konverzija (cast).`],
];

function hintFor(message) {
  for (const [re, make] of HINTS) {
    const m = re.exec(message);
    if (m) return make(m);
  }
  return null;
}

/**
 * @param {string} output         ceo stderr javac-a
 * @param {object} [options]
 * @param {string} [options.cwd]  folder iz kog je javac pokrenut — relativne
 *                                putanje iz poruka pretvaramo u apsolutne
 * @returns {{ diagnostics: object[], other: string[] }}
 *          other = poruke koje nisu vezane za liniju (npr. "error: file not found")
 */
function parseJavacOutput(output, options = {}) {
  const lines = String(output || '').split(/\r?\n/);
  const diagnostics = [];
  const other = [];
  let current = null;
  let i = 0;

  const finish = () => {
    if (!current) return;
    const hint = hintFor(current.message);
    if (current.details.length) current.message += '\n' + current.details.join('\n');
    if (hint) current.message += `\n→ ${hint}`;
    delete current.details;
    diagnostics.push(current);
    current = null;
  };

  while (i < lines.length) {
    const text = lines[i];
    const header = HEADER_RE.exec(text);

    if (header) {
      finish();
      const [, file, lineNo, level, rawMessage] = header;
      // "[rawtypes] found raw type: List" -> code 'rawtypes', poruka bez zagrada
      const category = /^\[([\w-]+)\]\s*(.*)$/.exec(rawMessage);
      current = {
        file: options.cwd ? path.resolve(options.cwd, file) : file,
        line: Number(lineNo),
        column: null,
        severity: level === 'error' ? 'error' : level === 'warning' ? 'warning' : 'info',
        code: category ? category[1] : null,
        message: category ? category[2] : rawMessage,
        details: [],
      };
      // Posle zaglavlja obično dolaze linija koda i linija sa karetom.
      if (i + 2 < lines.length + 1 && CARET_RE.test(lines[i + 2] || '')) {
        current.column = lines[i + 2].indexOf('^') + 1;
        i += 3;
      } else {
        i += 1;
      }
      continue;
    }

    if (current && /^\s{2,}\S/.test(text)) {
      // Uvučeni detalji ("  symbol: variable x") pripadaju poslednjoj poruci.
      current.details.push(text.trim());
      i++;
      continue;
    }

    finish();
    if (text.trim() && !SUMMARY_RE.test(text.trim()) && !PICKED_UP_RE.test(text)) other.push(text);
    i++;
  }
  finish();
  return { diagnostics, other };
}

module.exports = { parseJavacOutput, hintFor };

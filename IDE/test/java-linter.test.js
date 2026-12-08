/**
 * Testovi za JS Java linter (src/renderer/js/lint/java-linter.js).
 *
 * Pokretanje:  npm test      (koristi ugrađeni Node test runner — bez biblioteka)
 *
 * Zašto testovi? Linter je čista funkcija (string ulaz -> lista dijagnostika),
 * pa je idealan za automatske testove. Svako novo pravilo treba da ima
 * test koji proverava (1) da PRIJAVLJUJE problem i (2) da NE prijavljuje
 * ispravan kod — lažne greške najviše zbunjuju studente.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { lintJava, tokenize } = require('../src/renderer/js/lint/java-linter.js');

/** Pomoćna funkcija: vraća samo dijagnostike datog pravila. */
function lint(source, ruleId, options) {
  const { diagnostics } = lintJava(source, options);
  return ruleId ? diagnostics.filter((d) => d.ruleId === ruleId) : diagnostics;
}

// ---------------------------------------------------------------------------
// Veliki ISPRAVAN primer: sadrži mnogo Java konstrukcija koje heuristike
// lako pogrešno protumače. Ne sme da proizvede nijednu grešku ni upozorenje.
// ---------------------------------------------------------------------------
const CLEAN = `package rs.vezbe.demo;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

/**
 * Demo klasa. Pogledaj i {@link Map}.
 */
public class Demo {
    public static final int MAX_SIZE = 10;
    private static final String GREETING = "Zdravo";
    private int brojač = 0;
    private final List<List<String>> matrix = new ArrayList<>();
    private String text = "a"
        + "b";
    private final Runnable task = new Runnable() {
        @Override
        public void run() {
            System.out.println("run");
        }
    };

    static {
        System.out.println("static init");
    }

    public Demo() {
        this(0);
    }

    public Demo(int start) {
        brojač = start;
    }

    @SuppressWarnings("unchecked")
    public <T> T identity(T value) {
        return value;
    }

    public int compute(int[] values, String... names) throws IOException {
        int total = 0;
        for (int i = 0; i < values.length; i++) {
            total += values[i];
        }
        for (String name : names) {
            if (name.isEmpty()) continue;
            total += name.length();
        }
        if (total > MAX_SIZE)
            total = MAX_SIZE;
        else
            total++;
        int[] data = {
            1, 2, 3
        };
        int[][] grid = {{1, 2}, {3, 4}};
        String result = total > 5
            ? "veliko"
            : "malo";
        List<String> items = List.of("a", "b")
            .stream()
            .map(s -> s.toUpperCase())
            .toList();
        Function<Integer, Integer> twice = x -> {
            int y = x * 2;
            return y;
        };
        do {
            total--;
        } while (total > 100);
        outer:
        for (int i = 0; i < 3; i++) {
            for (int j = 0; j < 3; j++) {
                if (j == 1) continue outer;
                if (i == 2) break outer;
            }
        }
        String day = switch (total) {
            case 1 -> "jedan";
            case 2 -> {
                String tmp = "dva";
                yield tmp;
            }
            default -> "više";
        };
        String block = """
            Tekst blok sa "navodnicima"
            i više redova
            """;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(System.in))) {
            String line;
            while ((line = reader.readLine()) != null) {
                System.out.println(line);
            }
        } catch (IOException e) {
            throw e;
        } finally {
            System.out.println("kraj");
        }
        Object o = result;
        if (o instanceof String str && !str.isEmpty()) {
            System.out.println(str);
        }
        char c = '\\'';
        long big = 1_000_000L;
        double d = .5e-3;
        System.out.println(GREETING + day + block + items + twice.apply(2) + c + big + d + data.length + grid.length);
        return total;
    }

    enum Boja {
        CRVENA("c") {
            @Override
            String opis() {
                return "crvena";
            }
        },
        PLAVA("p");

        private final String kod;

        Boja(String kod) {
            this.kod = kod;
        }

        String opis() {
            return kod;
        }
    }

    record Tacka(int x, int y) {
        Tacka {
            if (x < 0) throw new IllegalArgumentException("x");
        }
    }

    interface Oblik {
        double PI_APROKSIMACIJA = 3.14;

        double povrsina();
    }
}
`;

test('ispravan kod nema grešaka ni upozorenja', () => {
  const problems = lint(CLEAN, null, { fileName: 'Demo.java' }).filter((d) => d.severity !== 'info');
  assert.deepEqual(problems, []);
});

test('ispravan kod: saveti su samo očekivani (vitičaste zagrade)', () => {
  const infos = lint(CLEAN, null, { fileName: 'Demo.java' }).filter((d) => d.severity === 'info');
  assert.ok(infos.every((d) => d.ruleId === 'style/braces'), JSON.stringify(infos, null, 1));
});

// ---------------------------------------------------------------------------
// Tokenizer
// ---------------------------------------------------------------------------
test('tokenizer: pozicije su 1-bazirane i endColumn je isključiv (kao Monaco)', () => {
  const { tokens } = tokenize('int x = 5;');
  assert.deepEqual(tokens.map((t) => t.value), ['int', 'x', '=', '5', ';']);
  assert.equal(tokens[1].column, 5);
  assert.equal(tokens[1].endColumn, 6);
});

test('tokenizer: Windows prelomi (\\r\\n) broje se kao jedan red', () => {
  const { tokens } = tokenize('int a;\r\nint b;');
  assert.equal(tokens[3].value, 'int');
  assert.equal(tokens[3].line, 2);
  assert.equal(tokens[3].column, 1);
});

test('tokenizer: Unicode imena (brojač) su jedan identifikator', () => {
  const { tokens } = tokenize('int brojač = 1;');
  assert.equal(tokens[1].value, 'brojač');
  assert.equal(tokens[1].type, 'identifier');
});

test('tokenizer: generici se ne lepe u >> operator', () => {
  const { tokens } = tokenize('Map<String, List<Integer>> m;');
  assert.equal(tokens.filter((t) => t.value === '>').length, 2);
});

// ---------------------------------------------------------------------------
// syntax/unterminated
// ---------------------------------------------------------------------------
test('nezatvoren string se prijavljuje', () => {
  const d = lint('class A { String s = "abc; }', 'syntax/unterminated');
  assert.equal(d.length, 1);
  assert.match(d[0].message, /String nije zatvoren/);
});

test('nezatvoren komentar se prijavljuje', () => {
  const d = lint('class A { /* komentar \n }', 'syntax/unterminated');
  assert.equal(d.length, 1);
});

// ---------------------------------------------------------------------------
// syntax/brackets
// ---------------------------------------------------------------------------
test('nezatvorena vitičasta zagrada', () => {
  const d = lint('class A {\n  void f() {\n  }\n', 'syntax/brackets');
  assert.equal(d.length, 1);
  assert.equal(d[0].startLineNumber, 1);
  assert.match(d[0].message, /nije zatvorena/);
});

test('višak zatvorene zagrade', () => {
  const d = lint('class A { void f() { foo()); } }', 'syntax/brackets');
  assert.equal(d.length, 1);
  assert.match(d[0].message, /Višak/);
});

// ---------------------------------------------------------------------------
// syntax/semicolon
// ---------------------------------------------------------------------------
test('nedostaje ; posle poziva metode', () => {
  const src = 'class A {\n  void f() {\n    System.out.println("x")\n    int y = 5;\n  }\n}';
  const d = lint(src, 'syntax/semicolon');
  assert.equal(d.length, 1);
  assert.equal(d[0].startLineNumber, 3);
  assert.equal(d[0].severity, 'error');
});

test('nedostaje ; pre zatvorene vitičaste zagrade', () => {
  const src = 'class A {\n  int f() {\n    return 5\n  }\n}';
  assert.equal(lint(src, 'syntax/semicolon').length, 1);
});

test('nedostaje ; posle literala', () => {
  const src = 'class A {\n  void f() {\n    int x = 5\n    x++;\n  }\n}';
  assert.equal(lint(src, 'syntax/semicolon').length, 1);
});

test('nedostaje ; posle inicijalizacije polja u telu klase', () => {
  const src = 'class A {\n  private int x = 5\n  private int y;\n}';
  assert.equal(lint(src, 'syntax/semicolon').length, 1);
});

test('nema lažne ; greške za deklaraciju metode i anotacije', () => {
  const src = 'class A {\n  @Override\n  public String toString()\n  {\n    return "a";\n  }\n}';
  assert.deepEqual(lint(src, 'syntax/semicolon'), []);
});

// ---------------------------------------------------------------------------
// structure/public-class-name
// ---------------------------------------------------------------------------
test('javna klasa mora da odgovara imenu fajla', () => {
  const d = lint('public class Foo {}', 'structure/public-class-name', { fileName: 'Main.java' });
  assert.equal(d.length, 1);
  assert.match(d[0].message, /Foo\.java/);
});

test('ime se ne proverava za nesačuvan fajl', () => {
  assert.deepEqual(lint('public class Foo {}', 'structure/public-class-name', { fileName: null }), []);
});

test('ugnježdena public klasa nije problem', () => {
  const src = 'public class Main { public static class Inner {} }';
  assert.deepEqual(lint(src, 'structure/public-class-name', { fileName: 'Main.java' }), []);
});

// ---------------------------------------------------------------------------
// bug/unreachable-code
// ---------------------------------------------------------------------------
test('kod posle return je nedostižan', () => {
  const src = 'class A {\n  int f() {\n    return 1;\n    System.out.println("x");\n  }\n}';
  const d = lint(src, 'bug/unreachable-code');
  assert.equal(d.length, 1);
  assert.equal(d[0].startLineNumber, 4);
});

test('return u if-u bez zagrada ne blokira ostatak', () => {
  const src = 'class A {\n  int f(int x) {\n    if (x > 0) return 1;\n    return 2;\n  }\n}';
  assert.deepEqual(lint(src, 'bug/unreachable-code'), []);
});

test('break pa case u switch-u je ispravno', () => {
  const src = 'class A { void f(int x) { switch (x) { case 1: foo(); break; case 2: bar(); break; default: break; } } }';
  assert.deepEqual(lint(src, 'bug/unreachable-code'), []);
});

// ---------------------------------------------------------------------------
// bug/string-equality
// ---------------------------------------------------------------------------
test('poređenje stringa sa literalom preko ==', () => {
  const src = 'class A { void f(String s) { if (s == "da") {} } }';
  const d = lint(src, 'bug/string-equality');
  assert.equal(d.length, 1);
  assert.match(d[0].message, /"da"\.equals\(s\)/);
});

test('poređenje dve String promenljive preko !=', () => {
  const src = 'class A { void f() { String a = "x"; String b = "y"; if (a != b) {} } }';
  assert.equal(lint(src, 'bug/string-equality').length, 1);
});

test('== za brojeve i null je u redu', () => {
  const src = 'class A { void f(String s) { int a = 1; int b = 2; if (a == b || s == null) {} } }';
  assert.deepEqual(lint(src, 'bug/string-equality'), []);
});

// ---------------------------------------------------------------------------
// bug/empty-statement
// ---------------------------------------------------------------------------
test('if (x); je sumnjivo', () => {
  const src = 'class A { void f(boolean x) { if (x); { foo(); } } }';
  assert.equal(lint(src, 'bug/empty-statement').length, 1);
});

test('do { } while (x); je ispravno', () => {
  const src = 'class A { void f(boolean x) { do { foo(); } while (x); } }';
  assert.deepEqual(lint(src, 'bug/empty-statement'), []);
});

// ---------------------------------------------------------------------------
// bug/assignment-in-condition
// ---------------------------------------------------------------------------
test('if (x = true) je sumnjivo', () => {
  const src = 'class A { void f(boolean x) { if (x = true) {} } }';
  assert.equal(lint(src, 'bug/assignment-in-condition').length, 1);
});

test('dodela u dodatnim zagradama (idiom readLine) je u redu', () => {
  const src = 'class A { void f() { String l; while ((l = r.readLine()) != null) {} } }';
  assert.deepEqual(lint(src, 'bug/assignment-in-condition'), []);
});

// ---------------------------------------------------------------------------
// bug/empty-catch
// ---------------------------------------------------------------------------
test('prazan catch se prijavljuje', () => {
  const src = 'class A { void f() { try { g(); } catch (Exception e) {} } }';
  assert.equal(lint(src, 'bug/empty-catch').length, 1);
});

test('catch sa komentarom je svesna odluka', () => {
  const src = 'class A { void f() { try { g(); } catch (Exception e) { /* ignorišemo */ } } }';
  assert.deepEqual(lint(src, 'bug/empty-catch'), []);
});

// ---------------------------------------------------------------------------
// style/unused-import i style/wildcard-import
// ---------------------------------------------------------------------------
test('nekorišćen import je upozorenje sa oznakom "nepotrebno"', () => {
  const src = 'import java.util.List;\nimport java.util.Map;\nclass A { List<String> l; }';
  const d = lint(src, 'style/unused-import');
  assert.equal(d.length, 1);
  assert.match(d[0].message, /java\.util\.Map/);
  assert.deepEqual(d[0].tags, [1]);
});

test('import korišćen samo u Javadoc-u se ne prijavljuje', () => {
  const src = 'import java.util.Map;\n/** Vidi {@link Map}. */\nclass A {}';
  assert.deepEqual(lint(src, 'style/unused-import'), []);
});

test('import sa * je savet', () => {
  const d = lint('import java.util.*;\nclass A {}', 'style/wildcard-import');
  assert.equal(d.length, 1);
  assert.equal(d[0].severity, 'info');
});

// ---------------------------------------------------------------------------
// style/naming
// ---------------------------------------------------------------------------
test('imenovanje: klasa, metoda, promenljiva, konstanta, enum, paket', () => {
  const src = [
    'package rs.Vezbe;',
    'class mojaKlasa {',
    '  static final int maxVrednost = 5;',
    '  int Brojac = 0;',
    '  void Racunaj() {}',
    '  enum Smer { gore, DOLE }',
    '}',
  ].join('\n');
  const messages = lint(src, 'style/naming').map((d) => d.message);
  assert.equal(messages.length, 6, messages.join('\n'));
  assert.ok(messages.some((m) => m.includes("'MojaKlasa'")));
  assert.ok(messages.some((m) => m.includes("'MAX_VREDNOST'")));
  assert.ok(messages.some((m) => m.includes("'brojac'")));
  assert.ok(messages.some((m) => m.includes("'racunaj'")));
  assert.ok(messages.some((m) => m.includes("'GORE'")));
  assert.ok(messages.some((m) => m.includes("'Vezbe'")));
});

test('imenovanje: poređenje sa konstantom nije deklaracija', () => {
  const src = 'class A { static final int MAX = 5; void f(int x) { if (x > MAX) {} foo(x < MAX, MAX > x); } }';
  assert.deepEqual(lint(src, 'style/naming'), []);
});

// ---------------------------------------------------------------------------
// ostala stilska pravila
// ---------------------------------------------------------------------------
test('if bez vitičastih zagrada je savet', () => {
  const src = 'class A { void f(boolean x) { if (x) foo(); } }';
  const d = lint(src, 'style/braces');
  assert.equal(d.length, 1);
  assert.equal(d[0].severity, 'info');
});

test('predugačka linija', () => {
  const long = 'class A { String s = "' + 'x'.repeat(130) + '"; }';
  const d = lint(long, 'style/line-length');
  assert.equal(d.length, 1);
  assert.equal(d[0].startColumn, 121);
});

test('TODO komentar se ističe', () => {
  const d = lint('class A {\n  // TODO: dodati validaciju\n}', 'style/todo');
  assert.equal(d.length, 1);
  assert.equal(d[0].startLineNumber, 2);
  assert.match(d[0].message, /dodati validaciju/);
});

test('isključena pravila se preskaču', () => {
  const src = 'class A { void f(boolean x) { if (x) foo(); } }';
  assert.deepEqual(lint(src, 'style/braces', { disabledRules: ['style/braces'] }), []);
});

test('linter je brz (veliki fajl ispod 200 ms)', () => {
  const big = CLEAN.repeat(20);
  const { durationMs } = lintJava(big);
  assert.ok(durationMs < 200, `trajalo je ${durationMs} ms`);
});

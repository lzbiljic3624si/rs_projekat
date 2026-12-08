# Vežbe: Electron + Monaco editor (90 minuta)

**Predmet:** Razvoj softvera
**Projekat:** VimKod, editor koji izgleda kao VS Code, kuca se kao Vim i razume Javu

## Cilj časa: tri ideje

Projekat ima dosta delova. Ne objašnjavajte sve, nego ove tri ideje. Ostalo samo pokažite.

1. **Izolacija procesa i IPC.** Main proces (Node.js) sme sve, renderer (stranica) ne sme ništa.
   Između njih stoji preload sa tačnim spiskom dozvoljenih funkcija.
2. **Dijagnostike iz dva izvora.** JS linter radi trenutno, dok se kuca. `javac` radi tačno, ali sporije, na `:w`.
   Monaco ih prikazuje kroz isti mehanizam: markere sa različitim "vlasnicima".
3. **Pokretanje procesa i strimovanje izlaza.** F5 pokreće `javac` pa `java`. Izlaz stiže u delovima
   preko IPC-a, a unos (`Scanner`) ide nazad.

Usput se vide i obrasci iz predmeta: **Posmatrač** (`core/emitter.js`), **Komanda** (`core/commands.js`),
**Fasada** (`preload.js`), **ubrizgavanje zavisnosti / composition root** (`app.js`), **proširiva pravila** (`RULES` u linteru).

---

## Pre časa (dan ranije)

- [ ] Na svom laptopu: `npm install`, zatim `npm run smoke`. Sve stavke treba da budu `[ OK ]`.
- [ ] Isto na bar jednom računaru u laboratoriji (Windows, njihov JDK).
- [ ] Prvo pokretanje preuzima Electron (~100 MB). Studentima dajte instalaciju za domaći, a ne na početku časa.
- [ ] Sačuvajte `package-lock.json` posle uspešne instalacije (studenti onda koriste `npm ci`).
- [ ] Probajte `F9` (prezentacijski mod) na projektoru: font 22, tasteri se vide dole na sredini.
- [ ] Snimite rezervni video demonstracije.
- [ ] Vratite primere u početno stanje (`git checkout examples/` ili ponovo raspakujte zip).

**Ako nešto zakaže na času:** u `src/renderer/js/config.js` isključite problematičan deo
(`vimEnabledByDefault`, `jsLint`, `javacOnSave`) i izaberite **Pomoć → Ponovo učitaj prozor**.
**Pomoć → Provera okruženja** pokazuje šta ne radi.

---

## Satnica

| Vreme | Tema | Fajlovi |
|---|---|---|
| 0–5 | Demo gotove aplikacije | — |
| 5–20 | Electron: main, renderer, preload, IPC | `main.js`, `preload.js`, `ipc-handlers.js`, `workspace.js` |
| 20–35 | Monaco: učitavanje, editor i modeli, tema, markeri | `monaco-loader.js`, `app.js`, `documents.js`, `theme.js` |
| 35–45 | Vim mod i sukobi prečica | `vim-controller.js`, `statusbar.js`, `menu.js` |
| 45–65 | Lintovanje: JS pravila + javac | `java-linter.js`, `lint-manager.js`, `javac-output-parser.js` |
| 65–80 | F5: procesi, strimovanje, stdin, Stop | `run-controller.js`, `java-toolchain.js` |
| 80–90 | Zadatak uživo: novo lint pravilo + test, domaći | `java-linter.js`, `test/java-linter.test.js` |

---

## 0–5 min: Demo

1. `npm start`. Otvara se `Zdravo.java`, a dole levo stoji oznaka **NORMAL**.
2. `F5`. U panelu Izlaz se vide komande `javac` i `java`, pa ispis **"Zdravo, Đorđe!"**.
3. Vim: `i` (INSERT, oznaka postaje plava), nešto otkucajte, `Esc`, pa `dd`, `u`, `:w`.
4. Otvorite `StilskeGreske.java`: panel Problemi se odmah puni (`Ctrl+Shift+M`).

> Pitanje za studente: "Koji delovi ovoga su HTML/CSS, a koji traže pristup operativnom sistemu?"

## 5–20 min: Electron (ideja 1)

**`src/main/main.js`.** Pokažite `new BrowserWindow({...})` i tri bezbednosne opcije u `webPreferences`:

```js
contextIsolation: true, // stranica i preload imaju odvojene JS svetove
nodeIntegration: false, // stranica nema require('fs')
sandbox: true,          // renderer je kao tab u pregledaču
```

**DevTools (`F12`), konzola.** Pokažite da stranica nema Node:

```js
typeof process                  // 'undefined', nema Node-a
window.electronAPI               // samo funkcije koje je preload izložio
await electronAPI.readFile('C:\\Windows\\win.ini')   // "Pristup odbijen", vidi workspace.js
typeof require                   // 'function'?! To je Monaco-ov AMD require, NE Node-ov
```

**`src/preload/preload.js`.** `contextBridge.exposeInMainWorld('electronAPI', {...})`, po jedna funkcija za svaku akciju.
Naglasite šta se nikad ne radi: `exposeInMainWorld('ipc', ipcRenderer)`.

**`src/main/ipc-handlers.js`.** Sve tri varijante IPC-a su u komentaru na vrhu fajla:
`invoke/handle` (zahtev i odgovor), `send/on` (Stop, stdin) i `webContents.send` (izlaz programa).

**`src/main/workspace.js`.** "Ne veruj rendereru": main proces dozvoljava samo putanje koje je
korisnik izabrao kroz dijalog. Pokažite `isAllowed()`: zašto `path.relative` i šta je zamka sa `/tmp/abc` i `/tmp/abc2`.

## 20–35 min: Monaco

**`src/renderer/js/editor/monaco-loader.js`.** AMD: `require.config({ paths })`, pa `require([...])`.
Zašto je verzija zakucana na **0.52.2** (komentar u fajlu i README): monaco-vim AMD build zavisi od internog Monaco modula.
Zašto se monaco-vim učitava **posle** Monaca (isti komentar).

**`src/renderer/js/app.js`.** `monaco.editor.create(...)` i opcije: `automaticLayout`, `minimap`,
`bracketPairColorization`, `stickyScroll`. Promenite neku opciju uživo iz konzole:

```js
VimKod.app.editor.updateOptions({ minimap: { enabled: false }, fontSize: 24 })
```

**`src/renderer/js/editor/documents.js`.** Ključna ideja: **model ≠ editor**. Jedan editor, a svaki tab je jedan model.
Promena taba je `editor.setModel(...)` uz `saveViewState()` / `restoreViewState()`.
Pokažite i "nesačuvano" preko `getAlternativeVersionId()`: posle izmene i `u` (poništavanja) tačkica na tabu nestaje.

**Markeri uživo, iz konzole.** Ovo je ceo "API za greške":

```js
const m = VimKod.app.editor.getModel();
monaco.editor.setModelMarkers(m, 'demo', [{
  severity: monaco.MarkerSeverity.Error, message: 'Ćao sa vežbi!',
  startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 7,
}]);
// panel Problemi se sam osveži (onDidChangeMarkers); brisanje: setModelMarkers(m, 'demo', [])
```

**`src/renderer/js/editor/theme.js`.** Tokeni (`keyword.public`, `string`, `comment`…) i pravila boja. Ovo je Gruvbox, poznata Vim tema.

## 35–45 min: Vim

Uključite prezentacijski mod (`F9`), da publika vidi tastere.

**`src/renderer/js/editor/vim-controller.js`.** Vim se uključuje jednim pozivom, `MonacoVim.initVimMode(editor, cvor)`.
Ex komande se definišu sa `Vim.defineEx('write', 'w', fn)`, a `:w` poziva **istu komandu** kao `Ctrl+S` i meni (obrazac Komanda).

Demo: `ciw` (promeni reč), `.` (ponovi), `V` + `j` + `d`, `:q` na izmenjenom fajlu (poruka **E37**), pa `:q!`.

**`src/main/menu.js`.** Priča o sukobu prečica:
- podrazumevani Electron meni ima `Ctrl+R` = reload, a u Vim-u je `Ctrl+R` redo, pa student izgubi nesačuvan kod;
- na srpskom rasporedu **AltGr = Ctrl+Alt**, pa bi prečica `Ctrl+Alt+V` "pojela" znak `@`, a `Ctrl+Alt+B` znak `{`;
- `registerAccelerator: false` prikazuje prečicu u meniju, ali je ne "krade" od editora.

Napomena za studente: Vim komande rade samo sa **latiničnim** rasporedom tastature.

## 45–65 min: Lintovanje (ideja 2)

**`src/renderer/js/lint/java-linter.js`**, od vrha ka dnu:
1. **Tokenizer**: `"int x = 5;"` postaje `[int] [x] [=] [5] [;]`. Komentari idu u poseban niz.
2. **Analiza strukture**: stek za zagrade, pa vrsta svakog bloka (`class`, `code`, `array`). Pitanje: zašto
   pravilo za `;` ne sme da važi u inicijalizatoru niza `{1, 2, 3}`?
3. **Pravila**: niz `RULES`, svako pravilo ima `check(ctx)`. Pokažite `bug/string-equality`.

**Demo sa `StilskeGreske.java`:**
- ispravljajte probleme jedan po jedan i gledajte kako nestaju iz panela Problemi;
- obrišite `;`: crvena podvlaka se pojavi **odmah** (JS linter);
- `:w`: stiže i greška sa oznakom **javac** (drugi izvor, isti marker API).

**Demo sa `KompajlerskeGreske.java`:**
- JS linter **ne nalazi ništa**;
- `:w`: javac nalazi 3 greške i 2 upozorenja. Pitanje: zašto JS linter ne vidi `int broj = "pet";`?
  (Nema informacije o **tipovima**. To zna samo pravi kompajler.)

**`src/renderer/js/editor/lint-manager.js`.** Dva "vlasnika" markera (`vimkod-lint` i `javac`). javac markeri
se brišu čim se tekst promeni, jer više ne odgovaraju pozicijama.

**`src/main/javac-output-parser.js`.** javac ne vraća JSON, nego tekst za ljude. Pokažite format (komentar na vrhu)
i zamke: `C:\` putanje, `\r\n`, tabovi, "Picked up JAVA_TOOL_OPTIONS". Za svaku postoji test u `test/javac-output-parser.test.js`.

## 65–80 min: F5 (ideja 3)

**`src/main/java-toolchain.js`, metoda `run()`:**
- `spawn` bez shell-a: Stop tada ubija baš `java.exe`;
- `java` iz istog foldera kao `javac` (Oracle "javapath" zamka);
- UTF-8 opcije (pokažite `Zdravo.java` sa "Đorđe");
- izlaz u paketima na ~40 ms i gornja granica (zaštita od `while(true) println`).

**`src/renderer/js/run/run-controller.js`.** Tok događaja `phase → compiled → output… → exit` i `runId` (zašto?).

**Demo:**
1. `Kalkulator.java`: F5, pa kucajte u polje **stdin** (`2.5`, `*`, `4`). Priča o `Locale.US`: na srpskom Windows-u
   `Scanner` očekuje decimalni **zarez**.
2. Novi fajl (`Ctrl+Shift+N`) sa beskonačnom petljom:
   ```java
   public class Petlja {
       public static void main(String[] args) throws Exception {
           while (true) { System.out.println("tik"); Thread.sleep(200); }
       }
   }
   ```
   Sačuvajte kao `Petlja.java`, pa `F5` i `Shift+F5` (Stop).
3. `paketi/rs/vezbe/geometrija/Main.java`: paket i više fajlova, a u Izlazu se vidi `rs.vezbe.geometrija.Main`.

## 80–90 min: Zadatak uživo i domaći

### Zadatak (u paru, ~7 min): novo lint pravilo

Dodajte pravilo `bug/system-exit` koje upozorava na `System.exit(...)` i napišite test za njega.
Pokrenite `npm test`, zatim u aplikaciji **Pomoć → Ponovo učitaj prozor** i probajte pravilo.

<details>
<summary>Rešenje (proveren kod)</summary>

U `src/renderer/js/lint/java-linter.js`, kao novi element niza `RULES`:

```js
{
  id: 'bug/system-exit',
  severity: Severity.WARNING,
  title: 'System.exit()',
  description: 'System.exit() naglo gasi ceo JVM.',
  check(ctx) {
    const t = ctx.tokens;
    for (let i = 0; i + 3 < t.length; i++) {
      if (t[i].value === 'System' && t[i + 1].value === '.' && t[i + 2].value === 'exit' && t[i + 3].value === '(') {
        ctx.report({ start: t[i], end: t[i + 2] }, 'System.exit() naglo gasi ceo program — razmislite o return-u ili izuzetku');
      }
    }
  },
},
```

U `test/java-linter.test.js`:

```js
test('System.exit se prijavljuje', () => {
  const d = lint('class A {\n  void f() {\n    System.exit(1);\n  }\n}', 'bug/system-exit');
  assert.equal(d.length, 1);
  assert.equal(d[0].startLineNumber, 3);
});

test('metoda koja se slučajno zove exit nije problem', () => {
  assert.deepEqual(lint('class A { void f() { this.exit(1); } }', 'bug/system-exit'), []);
});
```
</details>

### Domaći zadaci (po težini)

1. **Ex komanda `:clear`**, koja briše panel Izlaz. Pomoć: `define('clear', 'cle', ...)` u `vim-controller.js`
   i komanda koja poziva `panel.clearOutput()`.
2. **Snippet-i** `psvm`, `sout`, `fori` preko `monaco.languages.registerCompletionItemProvider('java', ...)`.
   Koristite `insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet` i `${1:i}` u tekstu.
3. **Quick fix (`Ctrl+.`)** za `bug/string-equality` preko `monaco.languages.registerCodeActionProvider`.
   Iz `context.markers` uzmite marker sa `code === 'bug/string-equality'` i vratite akciju sa `edit`.
4. **Pamćenje otvorenih fajlova** između pokretanja (`localStorage`, ili JSON u `app.getPath('userData')` preko IPC-a).
5. **Svetla tema** (Gruvbox light): druga `defineTheme` + CSS promenljive pod `[data-theme="light"]`.
6. *(Napredno)* Prebacite renderer na **Vite + ESM** i najnoviji Monaco. Šta postaje lakše, a šta teže?

---

## Pitanja za proveru razumevanja

1. Zašto renderer ne može sam da pročita fajl, i kako to ipak radi? *(sandbox, preload, IPC, provera putanje u main procesu)*
2. Koja je razlika između Monaco **modela** i **editora**? *(model je sadržaj fajla, editor je prikaz; jedan editor, više modela)*
3. Zašto dva izvora grešaka imaju različite "vlasnike" markera? *(nezavisno osvežavanje: JS na svaki taster, javac na :w)*
4. Zašto JS linter ne može da nađe `int x = "pet";`? *(nema informacije o tipovima)*
5. Zašto `Ctrl+R` nije u meniju? *(Vim redo; podrazumevano bi ponovo učitao prozor i obrisao nesačuvan kod)*
6. Zašto se izlaz programa šalje u paketima, a ne liniju po liniju? *(broj IPC poruka; beskonačna petlja bi zamrzla UI)*
7. Šta rešava `-Dstdout.encoding=UTF-8` i zašto se problem vidi baš na Windows-u? *(Cp1250 umesto UTF-8)*
8. Zašto je Monaco zakucan na 0.52.2? *(AMD build + monaco-vim zavisi od internog modula)*

## Mapa: gde je šta

| Koncept | Fajl |
|---|---|
| bezbedna podešavanja prozora | `src/main/main.js` |
| šta stranica sme da pozove | `src/preload/preload.js` |
| tri vrste IPC-a | `src/main/ipc-handlers.js` |
| provera putanja ("ne veruj rendereru") | `src/main/workspace.js` |
| meni i sukobi prečica sa Vim-om | `src/main/menu.js` |
| javac, java, stdin, Stop, UTF-8 | `src/main/java-toolchain.js` |
| tekst javac-a u strukturu | `src/main/javac-output-parser.js` |
| AMD učitavanje Monaca | `src/renderer/js/editor/monaco-loader.js` |
| modeli, tabovi, "nesačuvano" | `src/renderer/js/editor/documents.js` |
| markeri iz dva izvora | `src/renderer/js/editor/lint-manager.js` |
| Vim i ex komande | `src/renderer/js/editor/vim-controller.js` |
| linter: tokeni, blokovi, pravila | `src/renderer/js/lint/java-linter.js` |
| obrazac Posmatrač / Komanda | `src/renderer/js/core/emitter.js`, `core/commands.js` |
| povezivanje svega | `src/renderer/js/app.js` |
| prekidači za čas | `src/renderer/js/config.js` |

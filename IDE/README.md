# RCode — Monaco + Vim + Java u Electronu

Primer desktop aplikacije za vežbe iz predmeta **Razvoj softvera**: editor koda koji izgleda kao
**VS Code**, kuca se kao u **Vim-u** i razume **Javu** (lintovanje + pokretanje programa).

- **Monaco** — isti editor kao u VS Code-u (tabovi, minimapa, paleta komandi `F1`)
- **Vim mod** (`monaco-vim`) — NORMAL/INSERT/VISUAL, `:w`, `:q`, `:wq`, `:e`, `:run`, `:make`…
- **Lintovanje Jave iz dva izvora**
  - JS linter u rendereru — trenutno, dok se kuca (15 pravila, radi i bez JDK-a)
  - `javac` u main procesu — prave greške kompajlera, na svako čuvanje (`:w` / `Ctrl+S`)
- **F5** — kompajlira i pokreće program; izlaz se vidi uživo, a unos (`Scanner`) se kuca u panel
- **Prezentacijski mod** (`F9`) — veliki font i prikaz pritisnutih tastera za projektor
- **Provera okruženja** — `npm run smoke` za par sekundi kaže šta (ne) radi na računaru

> Plan časa od 90 minuta, sa satnicom, demo koracima i zadacima, nalazi se u **[VEZBE.md](VEZBE.md)**.

---

## Ispit u RCode-u

Za lokalnu probu pokrenite `npm run demo:student` iz foldera `IDE`. RCode otvara panel **Ispit** direktno na profilu Ane Jovanović (indeks `42`, godina upisa `2024`) sa izborom između dve grupe. Možete da započnete probni zadatak, menjate kod i predate ga lokalnom demo serveru. Posle odjave možete ponovo da se prijavite kao `ana.jovanovic@example.test` sa lozinkom `rcode-demo`.

**Proba prijave preko Windows naloga.** Na istom Windows računaru pokrenite Spring Boot iz korena projekta sa `./mvnw.cmd spring-boot:run -Dspring-boot.run.profiles=windows-demo`, pa iz foldera `IDE` pokrenite `npm start -- --windows-demo`. Server tada sluša samo na `127.0.0.1`, sam čita `whoami` i prihvata samo nalog oblika `RAF\\korisnik`. Studentski nalog u bazi mora imati adresu `korisnik@raf.rs`; IDE potom automatski učitava postojeću studentsku formu. Na kućnom računaru bez RAF naloga ovaj tok neće proći; za kućnu probu koristite `npm run demo:student`. Ovo je lokalna demonstracija, ne Windows SSO za zajednički fakultetski server.

1. Pokrenite Spring Boot iz foldera `rs_projekat`. Server podrazumevano sluša na portu **6768**. U njegovom `.env` podesite MySQL, JWT i GitHub, kao u `.env.example`. Baza mora imati tabelu za radne kopije, koju Hibernate kreira pri pokretanju sa `DDL_AUTO=update`.
2. Iz foldera `IDE` pokrenite `npm ci`, zatim `npm start`. Za udaljeni server podesite `VIMKOD_API_URL` na njegovu HTTPS adresu pre pokretanja RCode-a. Lokalni podrazumevani URL je `http://127.0.0.1:6768`.
3. Otvorite **Ispit** iz leve trake ili kroz komandu **RCode: Ispitni panel** u paleti F1. Prijavite se postojećim studentskim ili nastavničkim nalogom.

**Nastavnik.** Izaberite predmet, ispitni rok, termin i grupu. Unesite naziv i izaberite folder projekta za objavu na GitHub-u. Pre početka termina dodajte e-poštu postojećih studentskih naloga na spisak grupe. U odeljku **Rešenja** možete da izaberete rok, termin, grupu, učionicu i studenta ili ostavite izborne filtere prazne. Otvorite predati rad, u editoru kliknite na red za komentar i unesite poene. Dugme **Preuzmi ZIP** čuva filtrirana rešenja u izabranu arhivu.

**Student.** Proverite podatke svog naloga, izaberite termin i grupu, pa kliknite **Započni ispit**. Prvo pokretanje je dostupno studentima sa spiska tokom prvih 30 minuta termina. Zadatak se kopira u studentski folder pored foldera `zadatak` u privatnom GitHub repozitorijumu roka. Tajmer u statusnoj traci odbrojava do kraja termina. RCode automatski šalje radne kopije posle kratke pauze u kucanju. Za raniji završetak izaberite **Predaj rad**. Na isteku vremena server proverava rok pre nego što prihvati automatsku predaju. Ako je klijent nedostupan, server posle petominutnog roka za prenos zaključuje poslednju primljenu verziju. Potvrđeni rad i komentari dostupni su u odeljku **Moje predaje**.

GitHub token servera mora imati pravo čitanja i pisanja sadržaja privatnog repozitorijuma povezanog sa rokom. Putanja unutar repozitorijuma ima oblik `rok/predmet/grupa/zadatak` za početni projekat i `rok/predmet/grupa/<studentski-folder>` za svaki rad.

RCode pokušava da popuni e-poštu iz `VIMKOD_EMAIL`, `USERPRINCIPALNAME`, `EMAIL` ili korisničkog naloga u operativnom sistemu. Ako Windows vrati samo kratko korisničko ime, podesite `VIMKOD_EMAIL_DOMAIN` da bi ga RCode spojio sa domenom ili unesite e-poštu ručno. Posle prijave se u odeljku **Podaci za polaganje** automatski popunjavaju ime, prezime, broj indeksa i godina upisa sa studentskog naloga na serveru. Grupu student bira sa liste za izabrani termin.

Za objavu, radnu kopiju i predaju važe ista ograničenja servera. Projekat može imati najviše 200 fajlova, 2 MiB po fajlu i 10 MiB ukupno. Novi fajl sačuvajte unutar foldera projekta kako bi ušao u predaju.

## 1. Brzi start

**Ugrađeni terminal.** Otvorite karticu **TERMINAL** u donjem panelu ili izaberite **Prikaz → Terminal**. Na Windows-u otvara PowerShell, a na macOS-u i Linux-u sistemski shell, u folderu izabranom u Exploreru. Terminal je dostupan i tokom ispita. Komanda `exit` zatvara sesiju, nakon čega možete da otvorite novu za trenutno izabrani folder.

**Potrebno:**
- [Node.js](https://nodejs.org) 22 ili 24 (LTS)
- JDK 17+ (npr. [Eclipse Temurin](https://adoptium.net)). JDK nije obavezan: bez njega radi sve osim `javac` provere i `F5`.

```bash
npm install        # preuzima electron, monaco-editor i monaco-vim
npm start          # pokreće aplikaciju
npm run smoke      # automatska provera okruženja (vidi odeljak 6)
npm test           # 89 automatskih testova (Node test runner)
npm run dev        # kao start, ali sa otvorenim DevTools-om
```

> **Prvo pokretanje traje duže.** Od Electrona 42 binarni fajl (~100 MB) se preuzima pri
> PRVOM pokretanju (`npm start` / `npm run smoke`), a ne tokom `npm install`. Uradite to jednom
> pre časa, dok ste na internetu. Ako 30 studenata to radi istovremeno, mreža u učionici neće izdržati.

## 2. Priprema za čas (preporuka)

1. Na računaru sa kog predajete, i na bar jednom računaru u laboratoriji: `npm install`, zatim `npm run smoke`.
2. Posle prve uspešne instalacije sačuvajte `package-lock.json` (npr. u git). Studenti onda koriste
   `npm ci`, pa dobijaju potpuno iste verzije svih paketa.
3. Opciono (isprobajte na jednom računaru pre časa), napravite prenosivu verziju koja ne traži Node na računarima studenata:
   ```bash
   npx @electron/packager . RCode --platform=win32 --arch=x64 --out=dist
   ```
   Rezultat je folder `dist/RCode-win32-x64` sa `RCode.exe`. Folder `examples` ide unutra.
4. Ako laboratorija koristi AppLocker ili antivirus, `.exe` iz korisničkog foldera može biti blokiran.
   Proverite unapred ili zamolite administratora da dozvoli folder.
5. Snimite kratak video demonstracije kao rezervu.

## 3. Arhitektura

```
┌──────────────────────────── MAIN proces (Node.js) ────────────────────────────┐
│ main.js          prozor, bezbednost, zatvaranje sa nesačuvanim izmenama       │
│ menu.js          meni bez prečica koje se biju sa Vim-om                      │
│ ipc-handlers.js  "API server": dijalozi, fajlovi, javac, pokretanje           │
│ workspace.js     dozvoljene putanje (renderer sme samo u otvoreni folder)     │
│ java-toolchain.js  JDK detekcija, javac, java, stdin/stdout, Stop             │
│ javac-output-parser.js  tekst javac-a -> {fajl, linija, kolona, poruka}       │
└────────────▲─────────────────────────────────────────────────┬────────────────┘
             │ ipcRenderer.invoke / send                        │ webContents.send
       ┌─────┴──────────── preload.js (contextBridge) ──────────▼────┐
       │  window.electronAPI = { readFile, checkJava, runJava, ... }  │
       └─────▲────────────────────────────────────────────────────────┘
┌────────────┴────────────── RENDERER (Chromium, sandbox) ───────────────────────┐
│ index.html + css/app.css    izgled (VS Code raspored, Gruvbox boje)            │
│ editor/monaco-loader.js     AMD učitavanje Monaca i monaco-vim-a               │
│ editor/documents.js         modeli = otvoreni fajlovi, tabovi, čuvanje          │
│ editor/lint-manager.js      JS linter + javac -> Monaco markeri                 │
│ editor/vim-controller.js    Vim mod i ex komande (:w, :q, :run...)             │
│ lint/java-linter.js         tokenizer -> analiza strukture -> pravila           │
│ ui/*.js                     tabovi, explorer, paneli, statusna traka            │
│ run/run-controller.js       F5: događaji iz main procesa -> panel Izlaz        │
│ app.js                      povezuje sve module (composition root)             │
└────────────────────────────────────────────────────────────────────────────────┘
```

### Struktura projekta

| Putanja | Sadržaj |
|---|---|
| `src/main/` | main proces (CommonJS, Node.js) |
| `src/preload/preload.js` | most renderer ↔ main (sme da učita samo modul `electron`) |
| `src/renderer/` | stranica sa editorom (klasične `<script>` skripte, bez bundlera) |
| `src/renderer/js/config.js` | podešavanja i prekidači (isključite deo koji zakaže na času) |
| `examples/` | Java primeri za čas (otvaraju se automatski) |
| `test/` | automatski testovi (`npm test`) |
| `.github/workflows/ci.yml` | provera na Windows-u i Linux-u preko GitHub Actions |

## 4. Ključne odluke (i zašto)

| Odluka | Zašto |
|---|---|
| **Monaco 0.52.2 + monaco-vim 0.4.2, AMD, bez bundlera** (tačne verzije) | monaco-vim AMD build traži interni modul `vs/editor/common/commands/shiftCommand`. Monaco je AMD build proglasio zastarelim u 0.53, a u 0.57 interni AMD moduli više nisu dostupni. 0.52.2 je poslednja verzija gde ovo radi bez bundlera. Prednost za čas: nema nevidljivog build koraka, sve se vidi u `index.html`. |
| **`win.loadFile()` (file://)**, `contextIsolation`, `sandbox`, bez `nodeIntegration` | Najmanje "lepka" koji može da zakaže. Electron preporučuje sopstveni protokol umesto `file://` da bi se ograničila šteta od XSS-a; ova aplikacija ne učitava ništa sa interneta, pa je to svestan kompromis (vidi odeljak 9). |
| **Naše skripte nisu UMD** | Monaco-ov AMD loader definiše globalni `define`. UMD fajl bi se registrovao kao anonimni AMD modul i loader bi javio grešku. Zato `java-linter.js` proverava samo `module` (Node) i inače koristi `window`. |
| **JS linter u glavnoj niti renderera** | Traje par milisekundi (test: veliki fajl < 200 ms), pa Web Worker nije potreban. |
| **javac samo na čuvanje** (`:w`, `Ctrl+S`, `:make`) | JVM se ne pokreće na svaku pauzu u kucanju i nema zastarelih rezultata. Lako se pamti: "pravila dok kucaš, kompajler na :w". |
| **F5 = `javac -d tmp` pa `java -cp tmp paket.Klasa`** | Radi i sa paketima i sa više fajlova (`-sourcepath`), a obe komande se ispisuju u Izlazu, pa F5 nije "magija". |
| **`java` iz istog `bin` foldera kao `javac`** | `java` na PATH-u je na Windows-u često Oracle-ov "javapath" ka starom JRE-u, što daje `UnsupportedClassVersionError`. |
| **UTF-8 svuda** (`-encoding UTF-8`, `-Dstdout.encoding=UTF-8`…) | Inače Windows koristi Cp1250 i "Đorđe" postaje "?or?e". |
| **Izlaz u paketima (~40 ms) i gornja granica** | `while(true) println` bi zatrpao IPC i zamrznuo prozor. |
| **Meni bez `Ctrl+<slovo>` prečica koje koristi Vim**, nikad `Ctrl+Alt` | Podrazumevani `Ctrl+R` (reload) briše nesačuvan kod umesto Vim-ovog redo. Na srpskom rasporedu **AltGr = Ctrl+Alt**: `Ctrl+Alt+V` bi "pojeo" `@`, a `Ctrl+Alt+B` znak `{`. |
| **Renderer ne čita disk sam** | Sve ide kroz IPC, a main proces dozvoljava samo putanje koje je korisnik izabrao (`workspace.js`). Pošiljalac svake IPC poruke se proverava. |

## 5. Lint pravila (JS linter)

| ID | Nivo | Šta prijavljuje |
|---|---|---|
| `syntax/unterminated` | greška | nezatvoren string, karakter, komentar ili text block; nepoznat znak |
| `syntax/brackets` | greška | neuparene `( ) [ ] { }` |
| `syntax/semicolon` | greška | nedostaje `;` (heuristika: radije propušta nego što lažno prijavljuje) |
| `structure/public-class-name` | greška | `public class Foo` u fajlu `Main.java`; više javnih klasa |
| `bug/unreachable-code` | greška | kod posle `return` / `throw` / `break` / `continue` |
| `bug/string-equality` | upozorenje | `s == "da"` (predlaže `"da".equals(s)`) |
| `bug/empty-statement` | upozorenje | `if (x);` |
| `bug/assignment-in-condition` | upozorenje | `if (x = true)` |
| `bug/empty-catch` | upozorenje | prazan `catch` (komentar unutra = svesna odluka) |
| `style/unused-import` | upozorenje | nekorišćen import (prikazan izbledelo, kao u VS Code-u) |
| `style/wildcard-import` | savet | `import java.util.*;` |
| `style/naming` | savet | PascalCase klase, camelCase metode/promenljive, `KONSTANTE`, paketi malim slovima |
| `style/braces` | savet | `if` / `for` / `while` / `else` bez `{ }` |
| `style/line-length` | savet | linija duža od 120 znakova |
| `style/todo` | savet | `TODO` / `FIXME` / `XXX` u komentarima |

Pravila se isključuju u `src/renderer/js/config.js`: `disabledLintRules: ['style/braces']`.
Novo pravilo se dodaje kao objekat u niz `RULES` u `java-linter.js` (zadatak u VEZBE.md).

## 6. Provera okruženja: `npm run smoke`

Aplikacija se pokrene, renderer prođe kroz niz provera, a main proces ispiše izveštaj u terminal
i izađe sa kodom 0 (sve OK) ili 1 (nešto ne radi):

```
=== RCode — provera okruženja (smoke test) ===
  [ OK ] Preload API (window.electronAPI) — 18 funkcija dostupno
  [ OK ] IPC: main proces odgovara — Electron 45.4.1, Chromium …, Node …
  [ OK ] Monaco editor i Java jezik
  [ OK ] Codicon ikonice — font učitan
  [ OK ] monaco-vim (Vim mod) — uključen (mod: normal), ex komande registrovane
  [ OK ] JS linter -> Monaco markeri
  [ OK ] Čitanje fajlova preko IPC-a
  [ OK ] JDK (javac + java) — javac 21.0.x — C:\Program Files\…\javac.exe
  [ OK ] javac: ispravan fajl
  [ OK ] javac: prepoznavanje grešaka (parser)
  [ OK ] Pokretanje (F5) i srpska slova u izlazu — izlaz sadrži "Đorđe" i "čćžšđ"
REZULTAT: OK
```

Izveštaj sadrži i upozorenja i greške iz konzole renderera (npr. CSP blokade). Iste provere se
pokreću iz aplikacije: **Pomoć → Provera okruženja** (rezultat ide u panel Izlaz).

## 7. Prečice i Vim komande

| Prečica | Akcija |
|---|---|
| `F5` / `Shift+F5` | pokreni / zaustavi Java program |
| `Ctrl+S`, `Ctrl+Shift+S` | sačuvaj (+ javac provera), sačuvaj kao |
| `Ctrl+Shift+B` | provera kompajlerom bez pokretanja |
| `F1`, `Ctrl+Shift+P` | paleta komandi (komande počinju sa "RCode:") |
| `Ctrl+Shift+E`, `Ctrl+J` | Explorer, donji panel |
| `Ctrl+Shift+M`, `Ctrl+Shift+U` | Problemi, Izlaz |
| `Ctrl+Shift+N`, `Ctrl+F4` | novi Java fajl, zatvori tab |
| `F8` | sledeći problem (Monaco) |
| `F9`, `F12` | prezentacijski mod, DevTools |

| Vim komanda | Akcija |
|---|---|
| `:w` `:wa` | sačuvaj / sačuvaj sve (+ javac) |
| `:q` `:q!` `:qa` `:qa!` | zatvori tab (odbija nesačuvan fajl, `!` odbacuje izmene) |
| `:wq` `:x` | sačuvaj i zatvori |
| `:e Ime.java`, `:e` | otvori fajl po imenu / dijalog |
| `:enew` | novi fajl |
| `:run`, `:make` | pokreni program, provera kompajlerom |
| `:Ex` | prikaži/sakrij Explorer |

Klik na oznaku moda (dole levo) uključuje i isključuje Vim. Isto radi i **Prikaz → Vim mod**.

## 8. Testovi

`npm test` pokreće 89 testova (ugrađeni `node --test`):

| Fajl | Šta proverava |
|---|---|
| `test/java-linter.test.js` | sva pravila, oba smera: prijavljuje problem i ne prijavljuje ispravan kod (veliki "čist" primer sa generikom, lambdama, switch izrazima, text blokovima, recordima…) |
| `test/javac-output-parser.test.js` | stvaran izlaz javac-a, Windows putanje (`C:\`), `\r\n`, tabovi, "Picked up…" linije |
| `test/java-toolchain.test.js` | **sa pravim JDK-om**: javac provera, F5, `Scanner` + stdin, paketi, izuzeci, Stop, zaštita od beskonačne petlje, UTF-8 |
| `test/workspace.test.js` | provera putanja (izlazak iz foldera, isti prefiks imena), BOM, binarni fajlovi |
| `test/main-process.test.js` | main proces i preload sa lažnim Electronom: bezbedna podešavanja prozora, svi IPC kanali imaju handlere, odbijanje stranog pošiljaoca, ceo F5 tok kroz `window.electronAPI`, prečice u meniju bez sukoba sa Vim-om, sve komande postoje |

Testovi koji traže JDK se preskaču ako JDK nije instaliran.

## 9. Rešavanje problema

| Simptom | Uzrok i rešenje |
|---|---|
| Prozor kaže "Monaco loader … nije pronađen" | `npm install` nije završen. Pokrenite ga ponovo u folderu projekta. |
| Statusna traka: "JDK nije pronađen" | Instalirajte JDK 17+ i podesite `JAVA_HOME` ili `PATH`. JRE nije dovoljan, potreban je `javac`. |
| U Izlazu `?` umesto č/ć/š | Stariji JDK. Proverite `javac -version` (preporuka: 17+). |
| U konzoli: "Could not create web worker(s)…" | Bezopasno upozorenje. Monaco tada radi pomoćne poslove u glavnoj niti, a za Javu to nije primetno. |
| Vim komande (`h j k l`, `dd`) ne rade | Raspored tastature je ćirilični. Prebacite na latinicu (`Win+Space` / `Alt+Shift`). |
| `{ }` i `[ ]` ne rade kao Vim pokreti | Na srpskom rasporedu se kucaju preko AltGr (= Ctrl+Alt). Kucanje u INSERT modu radi normalno. |
| javac/java ne nalaze fajl, a putanja sadrži č/ć/š | Na Windows-u sa engleskim jezikom sistema Java ne prima takve putanje. Premestite projekat npr. u `C:\vezbe\rcode`. |
| `npm start` "visi" pri prvom pokretanju | Preuzima se Electron (~100 MB). Iza proksija podesite `HTTPS_PROXY`. |

## Semantička Java dopuna

Otvorite korenski folder Java projekta u RCode-u. Eclipse JDT LS indeksira klase i biblioteke. Predlozi dok kucate i na **Ctrl+Space** prikazuju dostupne metode, polja, generičke tipove i nasleđene članove. Pri izboru klase RCode može da doda import. Prvo indeksiranje može da potraje.

- **F12** otvara deklaraciju, uključujući dostupni izvor Java biblioteke.
- Prelazak mišem preko simbola prikazuje tip i dokumentaciju. Unos argumenta prikazuje potpis metode.
- Desni klik na Java tip i **Prikaži hijerarhiju Java tipa** prikazuje neposredne nadtipove i podtipove u panelu **Izlaz**.

RCode koristi JDT LS iz lokalne VS Code ekstenzije **Language Support for Java by Red Hat** ili iz foldera distribucije navedenog u **JDTLS_HOME**. Samostalna distribucija zahteva JDK koji ta verzija JDT LS-a podržava. Kada server nije dostupan, editor nudi lokalne Java predloge i šablone. Maven i Gradle se uvoze za obične otvorene projekte. U ispitnim kopijama Java server indeksira izvore i dostupne JAR fajlove iz foldera **lib** bez pokretanja uvoza build skripti.

## 10. Moguća poboljšanja i nove tehnologije

- **Vite + ESM Monaco** (najnovija verzija): `import * as monaco from 'monaco-editor'`, workeri preko `?worker`, HMR. Ovo je prirodan "korak 2" kad pređete sa AMD-a.
- **Sopstveni protokol** (`protocol.handle('app', …)`) umesto `file://`, kao VS Code (`vscode-file://`), po bezbednosnoj preporuci Electrona.
- **Kompajler kao servis**: mali `CompileServer.java` sa `javax.tools.JavaCompiler`. JVM ostaje pokrenut, pa javac proverava i dok se kuca, sa tačnim opsezima grešaka.
- **Snippet-i i quick fix**: `monaco.languages.registerCompletionItemProvider` (`psvm`, `sout`) i `registerCodeActionProvider` (`Ctrl+.`). Oba su zadaci u VEZBE.md.
- **Formatiranje**: google-java-format ili prettier-plugin-java preko IPC-a.
- **Pakovanje i instaler**: Electron Forge ili electron-builder; E2E testovi sa Playwright-ovim `_electron`.
- **TypeScript** za renderer i main (tipovi za `monaco` i `electron` API).

## Licenca

MIT. Monaco Editor (MIT, Microsoft), monaco-vim (MIT), Electron (MIT).

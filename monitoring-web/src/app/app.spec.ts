import { SkolskaGodinaPipe } from './skolska-godina.pipe';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { vi } from 'vitest';
import { appConfig } from './app.config';

describe('SkolskaGodinaPipe', () => {
  it('dodaje sledeću godinu sa dve cifre', () => {
    const pipe = new SkolskaGodinaPipe();
    expect(pipe.transform(2026)).toBe('2026/27');
    expect(pipe.transform(2099)).toBe('2099/00');
    expect(pipe.transform(null)).toBe('');
  });
});

describe('Monitoring ispita', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let page: HTMLElement;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create('/');
    page = harness.routeNativeElement!;
  });

  afterEach(() => {
    vi.useRealTimers();
    http.verify();
  });

  function setField(id: string, value: string) {
    const field = page.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
      `#${id}`,
    )!;
    field.value = value;
    expect(field.value).toBe(value);
    field.dispatchEvent(new Event('input'));
    if (field.tagName === 'SELECT') field.dispatchEvent(new Event('change'));
    TestBed.tick();
  }

  function login(uloga = 'PROFESOR', profesor = uloga === 'PROFESOR') {
    setField('email', 'profesor@example.com');
    setField('lozinka', 'lozinka');
    page.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    const request = http.expectOne('/api/auth/login');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ email: 'profesor@example.com', lozinka: 'lozinka' });
    request.flush({ uloga, profesor, token: 'token', istice: new Date(Date.now() + 60_000).toISOString() });
    TestBed.tick();
  }

  it('zadržava studenta na prijavi', () => {
    login('STUDENT');
    expect(page.textContent).toContain('Pristup imaju profesori i superadmin');
    http.expectNone('/api/ucionice');
  });

  it('superadmin koji je i profesor bira između monitoringa i novog roka', () => {
    login('SUPERADMIN', true);
    const meni = page.querySelector('nav[aria-label="Glavni meni"]')!;
    expect(meni.querySelector('[aria-current="page"]')?.textContent).toContain('Monitoring');
    http.expectOne('/api/ucionice').flush([]);
    http.expectOne('/api/predaje-predmet/moji').flush([]);
    http.expectOne('/api/rokovi').flush([]);
    Array.from(meni.querySelectorAll('button')).find((b) => b.textContent.includes('Novi rok'))!.click();
    TestBed.tick();
    expect(page.querySelector('#naziv-roka')).toBeTruthy();
    expect(page.querySelector('#ucionica')).toBeNull();
  });

  it('superadmin kreira rok i vidi GitHub repozitorijum', () => {
    login('SUPERADMIN');
    expect(page.querySelector('nav[aria-label="Glavni meni"]')).toBeNull();
    expect(page.querySelector('#naziv-roka')).toBeTruthy();
    http.expectNone('/api/ucionice');
    setField('vrsta-roka', 'KOLOKVIJUM');
    setField('naziv-roka', '1');
    setField('skolska-godina', '2026/27');
    setField('pocetak-roka', '2027-01-10');
    setField('kraj-roka', '2027-01-25');
    page.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    const zahtev = http.expectOne('/api/superadmin/rokovi');
    expect(zahtev.request.method).toBe('POST');
    expect(zahtev.request.headers.get('Authorization')).toBe('Bearer token');
    const datumi = { datumPocetka: '2027-01-10', datumKraja: '2027-01-25' };
    expect(zahtev.request.body).toEqual({ vrsta: 'KOLOKVIJUM', naziv: '1', skolskaGodina: '2026/27', ...datumi });
    zahtev.flush({ id: 7, vrsta: 'KOLOKVIJUM', naziv: '1', skolskaGodina: 2026, ...datumi,
      repoPutanja: 'https://github.com/owner/kolokvijum-1-2026-27' });
    TestBed.tick();
    expect(page.querySelector<HTMLAnchorElement>('a[href="https://github.com/owner/kolokvijum-1-2026-27"]')).toBeTruthy();
  });

  it('superadmin može da doda datume već kreiranom roku', async () => {
    login('SUPERADMIN');
    page.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!.click();
    TestBed.tick();
    const rok = { id: 7, naziv: 'Januar', skolskaGodina: 2026, datumPocetka: null, datumKraja: null };
    http.expectOne('/api/superadmin/rokovi').flush([rok]);
    await harness.fixture.whenStable();
    setField('postojeci-rok', '7');
    setField('postojeci-pocetak', '2027-01-10');
    setField('postojeci-kraj', '2027-01-25');
    page.querySelector('#datumi-postojecih-rokova form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    const zahtev = http.expectOne('/api/superadmin/rokovi/7/datumi');
    expect(zahtev.request.method).toBe('PUT');
    expect(zahtev.request.body).toEqual({ datumPocetka: '2027-01-10', datumKraja: '2027-01-25' });
    zahtev.flush({ ...rok, ...zahtev.request.body });
    TestBed.tick();
    expect(page.textContent).toContain('Datumi roka su sačuvani.');
  });

  it('zakazuje termin, vezuje repozitorijum i objavljuje folder za grupu', async () => {
    login();
    const ucionica = { id: 1, naziv: 'Lab 1' };
    const rok = { id: 4, naziv: 'Januar', skolskaGodina: 2026, vrsta: 'ISPIT', repoPutanja: null };
    const grupa = { id: 6, naziv: 'Grupa A' };
    http.expectOne('/api/ucionice').flush([ucionica]);
    http
      .expectOne('/api/predaje-predmet/moji')
      .flush([{ predmet: { id: 3, naziv: 'Programiranje' } }]);
    http.expectOne('/api/rokovi').flush([rok]);
    await harness.fixture.whenStable();
    setField('ucionica', '1');
    setField('predmet', '3');
    setField('rok', '4');
    http
      .expectOne((request) => request.url === '/api/termini')
      .flush([]);
    await harness.fixture.whenStable();
    page.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!.click();
    TestBed.tick();
    setField('datum-termina', '2027-01-15');
    setField('pocetak-termina', '09:00');
    setField('kraj-termina', '13:99');
    TestBed.tick();
    expect(page.querySelector<HTMLButtonElement>('#novi-termin button[type="submit"]')!.disabled).toBe(true);
    setField('kraj-termina', '11:00');
    page.querySelector('#novi-termin')!.dispatchEvent(new Event('submit', { cancelable: true }));
    const termin = http.expectOne('/api/termini');
    expect(termin.request.method).toBe('POST');
    expect(termin.request.body).toEqual({
      datum: '2027-01-15', vremePocetak: '09:00', vremeKraja: '11:00', ucionicaId: 1, predmetId: 3, rokId: 4,
    });
    termin.flush(5);
    TestBed.tick();
    const napredak = {
      ukupnoPrijavljenih: 0,
      preuzeli: 0,
      predali: 0,
      josRade: 0,
      pregledani: 0,
      studenti: [],
    };
    http.expectOne('/api/monitoring/termin/5').flush(napredak);
    http.expectOne('/api/rokovi/4').flush(rok);
    http.expectOne('/api/grupe?terminId=5').flush([]);
    http.expectOne('/api/prijave/predmet/3/rok/4').flush([]);
    await harness.fixture.whenStable();

    const submit = (selector: string) => {
      page.querySelector(selector)!.dispatchEvent(new Event('submit', { cancelable: true }));
      TestBed.tick();
    };
    setField('nova-grupa', grupa.naziv);
    submit('form:has(#nova-grupa)');
    const dodajGrupu = http.expectOne('/api/grupe');
    expect(dodajGrupu.request.body).toEqual({ naziv: grupa.naziv, terminId: 5 });
    dodajGrupu.flush(grupa.id);
    TestBed.tick();
    http.expectOne('/api/grupe?terminId=5').flush([grupa]);
    const zadatakGrupe = await vi.waitFor(() => http.expectOne('/api/zadaci/grupa/6'));
    zadatakGrupe.flush(null, { status: 404, statusText: 'Not Found' });
    await harness.fixture.whenStable();
    expect(page.querySelector<HTMLSelectElement>('#grupa-ispita')!.value).toBe('6');

    const repoPutanja = 'https://github.com/vlasnik/januar';
    setField('repo-roka', repoPutanja);
    submit('form:has(#repo-roka)');
    const povezi = http.expectOne('/api/rokovi/edit/4');
    expect(povezi.request.method).toBe('PUT');
    expect(povezi.request.body).toEqual({
      naziv: rok.naziv,
      skolskaGodina: rok.skolskaGodina,
      repoPutanja,
    });
    povezi.flush({ ...rok, repoPutanja });
    TestBed.tick();

    const file = (path: string) => {
      const file = new File(['sadržaj'], path.split('/').at(-1)!);
      Object.defineProperty(file, 'webkitRelativePath', { value: path });
      return file;
    };
    const folder = page.querySelector<HTMLInputElement>('#folder-zadatka')!;
    Object.defineProperty(folder, 'files', {
      value: [
        file('Kalkulator/src/Main.java'),
        file('Kalkulator/README.md'),
        file('Kalkulator/.env'),
      ],
    });
    folder.dispatchEvent(new Event('change'));
    TestBed.tick();
    expect(page.textContent).toContain('Kalkulator · 2 fajlova za objavu');
    submit('#objava-zadatka');
    const objava = http.expectOne('/api/zadaci/objavi');
    expect(objava.request.headers.get('Authorization')).toBe('Bearer token');
    expect(objava.request.headers.has('Content-Type')).toBe(false);
    expect(objava.request.body.get('grupaId')).toBe('6');
    expect(objava.request.body.get('naziv')).toBe('Kalkulator');
    expect(objava.request.body.getAll('paths')).toEqual(['src/Main.java', 'README.md']);
    expect(objava.request.body.getAll('files').map((file: File) => file.name)).toEqual([
      'Main.java',
      'README.md',
    ]);
    objava.flush({ detail: 'Zadatak je već preuzet.' }, { status: 409, statusText: 'Conflict' });
    TestBed.tick();
    expect(page.textContent).toContain('Zadatak je već preuzet.');
    expect(page.textContent).toContain('Kalkulator · 2 fajlova za objavu');
    submit('#objava-zadatka');
    const link = `${repoPutanja}/tree/commit/Grupa-A/zadatak`;
    http
      .expectOne('/api/zadaci/objavi')
      .flush({ naziv: 'Kalkulator', githubCommit: 'commit', repoPutanja: link });
    TestBed.tick();
    expect(page.querySelector(`a[href="${link}"]`)).toBeTruthy();

    setField('mejlovi-studenata', 'Ana@example.com, ana@example.com\npetar@example.com');
    submit('#upis-studenata');
    const upis = http.expectOne('/api/prijave/predmet/3/rok/4/spisak');
    expect(upis.request.body).toEqual({ emailovi: ['ana@example.com', 'petar@example.com'] });
    upis.flush([{ id: 11, student: { id: 7, ime: 'Ana', prezime: 'Antić', email: 'ana@example.com' } }]);
    TestBed.tick();
    http.expectOne('/api/monitoring/termin/5').flush(napredak);
    expect(page.textContent).toContain('Spisak za predmet i rok je sačuvan.');
    const ukloni = Array.from(page.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Ukloni');
    ukloni?.click();
    TestBed.tick();
    http.expectOne('/api/prijave/delete/11').flush(null);
    TestBed.tick();
    http.expectOne('/api/prijave/predmet/3/rok/4').flush([]);
    TestBed.tick();
    expect(page.textContent).toContain('Student je uklonjen sa spiska.');
  });

  it('osvežava statuse u izabranom terminu i uklanja stare podatke pri promeni učionice', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    login();
    const rooms = http.expectOne('/api/ucionice');
    expect(rooms.request.headers.get('Authorization')).toBe('Bearer token');
    const a = { id: 1, naziv: 'Lab 1' };
    const b = { id: 2, naziv: 'Lab 2' };
    rooms.flush([a, b]);
    http
      .expectOne('/api/predaje-predmet/moji')
      .flush([{ predmet: { id: 3, naziv: 'Programiranje' } }]);
    http.expectOne('/api/rokovi').flush([
      { id: 4, naziv: 'Januar', skolskaGodina: 2026 },
      { id: 8, naziv: '2', vrsta: 'KOLOKVIJUM', skolskaGodina: 2026 },
    ]);
    await harness.fixture.whenStable();

    setField('ucionica', '1');
    setField('predmet', '3');
    setField('rok', '4');
    const request = http.expectOne((request) => request.url === '/api/termini');
    expect(request.request.params.get('predmetId')).toBe('3');
    expect(request.request.params.get('rokId')).toBe('4');
    request.flush(
      [a, b].map((ucionica, index) => ({
        id: index + 5,
        ucionica,
        datum: '2026-01-15',
        vremePocetka: '09:00',
        vremeKraja: '11:00',
      })),
    );
    await harness.fixture.whenStable();
    expect(page.querySelector('#rok option[value="4"]')?.textContent).toContain('Januar · 2026/27');
    expect(page.querySelector('#rok option[value="8"]')?.textContent).toContain('Kolokvijum 2 · 2026/27');
    const termini = page.querySelector<HTMLSelectElement>('#termin')!;
    expect(Array.from(termini.options, (option) => option.value)).toEqual(['', '5']);
    setField('termin', '5');
    const student = { id: 1, ime: 'Ana', prezime: 'Antić', smer: 'RI', brIndeksa: '12/2024' };
    const napredak = {
      terminId: 5,
      ukupnoPrijavljenih: 1,
      preuzeli: 1,
      pregledani: 0,
    };
    http.expectOne('/api/monitoring/termin/5').flush({
      ...napredak,
      predali: 0,
      josRade: 1,
      studenti: [{ student, status: 'PREUZET' }],
    });
    await harness.fixture.whenStable();
    expect(page.textContent).toContain('Ana Antić');
    expect(page.textContent).toContain('RI 12/2024');

    const row = page.querySelector('tbody tr');
    expect(row?.textContent).toContain('Još radi');
    vi.advanceTimersByTime(5_000);
    TestBed.tick();
    const automatskoOsvezavanje = http.expectOne('/api/monitoring/termin/5');
    expect(page.querySelector('tbody tr')).toBe(row);

    vi.advanceTimersByTime(5_000);
    TestBed.tick();
    http.expectNone('/api/monitoring/termin/5');
    automatskoOsvezavanje.flush({
      ...napredak,
      predali: 1,
      josRade: 0,
      studenti: [{ student, status: 'PREDAT' }],
    });
    await harness.fixture.whenStable();
    expect(termini.value).toBe('5');
    expect(page.querySelector('tbody tr')).toBe(row);
    expect(row?.textContent).toContain('Predat');
    expect(page.textContent).toMatch(/Predali\s*1/);

    const refreshButton = Array.from(page.querySelectorAll('button')).find((button) =>
      button.textContent.includes('Osveži podatke'),
    )!;
    refreshButton.click();
    TestBed.tick();
    const refresh = http.expectOne('/api/monitoring/termin/5');

    setField('ucionica', '2');
    expect(refresh.cancelled).toBe(true);
    expect(Array.from(termini.options, (option) => option.value)).toEqual(['', '6']);
    expect(termini.value).toBe('');
    expect(page.textContent).not.toContain('Ana Antić');
    http.expectNone('/api/monitoring/termin/6');

    setField('termin', '6');
    http
      .expectOne('/api/monitoring/termin/6')
      .flush(null, { status: 401, statusText: 'Unauthorized' });
    TestBed.tick();
    expect(page.querySelector('#email')).toBeTruthy();
  });
});

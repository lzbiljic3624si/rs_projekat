import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { vi } from 'vitest';
import { appConfig } from './app.config';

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
    const field = page.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!;
    field.value = value;
    expect(field.value).toBe(value);
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input'));
    TestBed.tick();
  }

  function login(uloga = 'PROFESOR') {
    setField('email', 'profesor@example.com');
    setField('lozinka', 'lozinka');
    page.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    const request = http.expectOne('/api/auth/login');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ email: 'profesor@example.com', lozinka: 'lozinka' });
    request.flush({ uloga, token: 'token', istice: new Date(Date.now() + 60_000).toISOString() });
    TestBed.tick();
  }

  it('zadržava studenta na prijavi', () => {
    login('STUDENT');
    expect(page.textContent).toContain('Pristup imaju samo profesori');
    http.expectNone('/api/ucionice');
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
    http.expectOne('/api/rokovi').flush([{ id: 4, naziv: 'Januar', skolskaGodina: 2026 }]);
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

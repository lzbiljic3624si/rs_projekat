import { HttpClient, HttpErrorResponse, httpResource } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormField, form, maxLength, required } from '@angular/forms/signals';
import { finalize, Observable } from 'rxjs';

interface Grupa {
  id: number;
  naziv: string;
}

interface Rok {
  naziv: string;
  skolskaGodina: number;
  repoPutanja: string | null;
}

interface Objava {
  naziv: string;
  repoPutanja: string;
  githubCommit: string | null;
}

interface Prijava {
  id: number;
  student: { id: number; ime: string; prezime: string; email: string };
}

const preskoceniFolderi = new Set([
  '.git',
  '.idea',
  '.vscode',
  '.gradle',
  'node_modules',
  'target',
  'out',
  'build',
  'dist',
]);
const MiB = 1024 * 1024;

// Priprema polaganja: grupa, projekat i spisak prijavljenih.
@Component({
  selector: 'app-exam-preparation',
  imports: [FormField],
  templateUrl: './exam-preparation.html',
})
export class ExamPreparation {
  readonly terminId = input.required<string>();
  readonly rokId = input.required<string>();
  readonly predmetId = input.required<string>();
  readonly vrsta = input.required<'ISPIT' | 'KOLOKVIJUM'>();
  readonly slanjePromenjeno = output<boolean>();
  readonly spisakPromenjen = output<void>();

  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  private readonly izborFoldera = viewChild<ElementRef<HTMLInputElement>>('izborFoldera');
  private readonly podaci = signal({ grupa: '', repo: '', naslov: '', studenti: '' });
  protected readonly obrazac = form(this.podaci, (polja) => {
    required(polja.grupa);
    required(polja.repo);
    required(polja.naslov);
    required(polja.studenti);
    maxLength(polja.grupa, 255);
    maxLength(polja.naslov, 255);
  });
  protected readonly rok = httpResource<Rok>(() => `/api/rokovi/${this.rokId()}`);
  protected readonly grupe = httpResource<Grupa[]>(() => ({
    url: '/api/grupe',
    params: { terminId: this.terminId() },
  }));
  protected readonly grupaId = signal('');
  protected readonly grupa = computed(() =>
    this.grupe.hasValue()
      ? this.grupe.value().find(({ id }) => String(id) === this.grupaId())
      : undefined,
  );
  protected readonly zadatak = httpResource<Objava>(() => {
    const grupa = this.grupa();
    return grupa ? `/api/zadaci/grupa/${grupa.id}` : undefined;
  });
  protected readonly spisak = httpResource<Prijava[]>(() => {
    return this.vrsta() === 'ISPIT'
      ? `/api/prijave/predmet/${this.predmetId()}/rok/${this.rokId()}` : undefined;
  });
  protected readonly greskaZadatka = computed(() => {
    const error = this.zadatak.error();
    return error && !(error instanceof HttpErrorResponse && error.status === 404);
  });
  protected readonly repo = computed(() =>
    this.rok.hasValue() ? this.rok.value().repoPutanja : null,
  );
  protected readonly objavljeniLink = computed(() => {
    const zadatak = this.zadatak.hasValue() ? this.zadatak.value() : null;
    return zadatak?.githubCommit ? zadatak.repoPutanja : null;
  });
  protected readonly folder = signal<{
    naziv: string;
    fajlovi: { fajl: File; putanja: string }[];
    preskoceno: number;
  } | null>(null);
  protected readonly greskaFoldera = signal('');
  protected readonly zauzeto = signal('');
  protected readonly greska = signal('');
  protected readonly potvrda = signal('');

  protected promeniGrupu(id: string) {
    this.grupaId.set(id);
    const input = this.izborFoldera()?.nativeElement;
    if (input) input.value = '';
    this.izaberiFolder(null);
    this.podaci.update((podaci) => ({ ...podaci, naslov: '', studenti: '' }));
    this.greska.set('');
    this.potvrda.set('');
  }

  // Ucitava lokalni projekat koji ce postati zadatak grupe.
  protected izaberiFolder(lista: FileList | null) {
    this.folder.set(null);
    this.greskaFoldera.set('');
    if (!lista?.length) return;

    const fajlovi = Array.from(lista, (fajl) => ({
      fajl,
      delovi: fajl.webkitRelativePath.split('/'),
    }));
    const naziv = fajlovi[0].delovi[0];
    if (!naziv || fajlovi.some(({ delovi }) => delovi.length < 2 || delovi[0] !== naziv)) {
      this.greskaFoldera.set('Izaberite folder projekta u pregledaču koji podržava izbor foldera.');
      return;
    }

    const zaSlanje = fajlovi
      .filter(({ delovi, fajl }) => {
        const ime = fajl.name.toLowerCase();
        return (
          !delovi.slice(1, -1).some((deo) => preskoceniFolderi.has(deo.toLowerCase())) &&
          ime !== '.git' &&
          !ime.endsWith('.class') &&
          !(ime === '.env' || (ime.startsWith('.env.') && ime !== '.env.example'))
        );
      })
      .map(({ fajl, delovi }) => ({ fajl, putanja: delovi.slice(1).join('/') }));
    if (
      !zaSlanje.length ||
      zaSlanje.length > 200 ||
      zaSlanje.some(({ fajl }) => fajl.size > 2 * MiB) ||
      zaSlanje.reduce((ukupno, { fajl }) => ukupno + fajl.size, 0) > 10 * MiB
    ) {
      this.greskaFoldera.set(
        'Folder mora imati od 1 do 200 fajlova, do 2 MiB po fajlu i 10 MiB ukupno.',
      );
      return;
    }
    this.folder.set({ naziv, fajlovi: zaSlanje, preskoceno: fajlovi.length - zaSlanje.length });
    if (!this.podaci().naslov.trim())
      this.podaci.update((podaci) => ({ ...podaci, naslov: naziv }));
  }

  // Dodaje grupu u izabrani termin polaganja.
  protected dodajGrupu(event: SubmitEvent) {
    event.preventDefault();
    const naziv = this.podaci().grupa.trim();
    if (!naziv || !this.obrazac.grupa().valid()) return;
    this.posalji(
      'Dodavanje grupe',
      this.http.post<number>('/api/grupe', { naziv, terminId: Number(this.terminId()) }),
      (id) => {
        this.podaci.update((podaci) => ({ ...podaci, grupa: '' }));
        this.promeniGrupu(String(id));
        this.grupe.reload();
        return `Grupa „${naziv}” je dodata.`;
      },
    );
  }

  // Povezuje GitHub repozitorijum sa ispitnim rokom.
  protected poveziRepo(event: SubmitEvent) {
    event.preventDefault();
    if (!this.rok.hasValue() || this.repo()) return;
    const repoPutanja = this.podaci().repo.trim();
    if (!/^https:\/\/github\.com\/[\w-]+\/[\w.-]+\/?$/i.test(repoPutanja)) {
      this.greska.set(
        'Unesite adresu privatnog repozitorijuma u formatu https://github.com/vlasnik/repozitorijum.',
      );
      return;
    }
    const { naziv, skolskaGodina } = this.rok.value();
    this.posalji(
      'Povezivanje repozitorijuma',
      this.http.put<Rok>(`/api/rokovi/edit/${this.rokId()}`, {
        naziv,
        skolskaGodina,
        repoPutanja,
      }),
      (rok) => {
        this.rok.set(rok);
        return 'Repozitorijum je povezan sa rokom.';
      },
    );
  }

  // Nastavnik objavljuje pripremljeni projekat za grupu.
  protected objavi(event: SubmitEvent, izbor: HTMLInputElement) {
    event.preventDefault();
    const grupa = this.grupa();
    const folder = this.folder();
    const naziv = this.podaci().naslov.trim();
    if (
      !grupa ||
      !folder ||
      !naziv ||
      !this.repo() ||
      !this.obrazac.naslov().valid() ||
      this.zadatak.isLoading() ||
      this.greskaZadatka()
    )
      return;

    const sadrzaj = new FormData();
    sadrzaj.append('naziv', naziv);
    sadrzaj.append('grupaId', String(grupa.id));
    for (const { fajl, putanja } of folder.fajlovi) {
      sadrzaj.append('paths', putanja);
      sadrzaj.append('files', fajl, fajl.name);
    }
    this.posalji(
      'Objavljivanje zadatka',
      this.http.post<Objava>('/api/zadaci/objavi', sadrzaj),
      (zadatak) => {
        this.zadatak.set(zadatak);
        izbor.value = '';
        this.folder.set(null);
        return `Zadatak „${zadatak.naziv}” je objavljen za grupu „${grupa.naziv}”.`;
      },
    );
  }

  // Dodaje studente na spisak za polaganje.
  protected dodajStudente(event: SubmitEvent) {
    event.preventDefault();
    const emailovi = [
      ...new Set(
        this.podaci()
          .studenti.toLowerCase()
          .split(/[\s,;]+/)
          .filter(Boolean),
      ),
    ];
    if (this.vrsta() !== 'ISPIT' || !emailovi.length) return;
    if (
      emailovi.length > 200 ||
      emailovi.some((email) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    ) {
      this.greska.set('Unesite od 1 do 200 ispravnih mejl adresa.');
      return;
    }
    this.posalji(
      'Dodavanje studenata',
      this.http.post<Prijava[]>(`/api/prijave/predmet/${this.predmetId()}/rok/${this.rokId()}/spisak`, { emailovi }),
      (spisak) => {
        this.spisak.set(spisak);
        this.podaci.update((podaci) => ({ ...podaci, studenti: '' }));
        this.spisakPromenjen.emit();
        return 'Spisak za predmet i rok je sačuvan.';
      },
    );
  }

  protected ukloniStudenta(id: number) {
    this.posalji(
      'Uklanjanje studenta',
      this.http.delete<void>(`/api/prijave/delete/${id}`),
      () => {
        this.spisak.reload();
        this.spisakPromenjen.emit();
        return 'Student je uklonjen sa spiska.';
      },
    );
  }

  private posalji<T>(radnja: string, zahtev: Observable<T>, uspeh: (rezultat: T) => string) {
    if (this.zauzeto()) return;
    this.zauzeto.set(radnja);
    this.slanjePromenjeno.emit(true);
    this.greska.set('');
    this.potvrda.set('');
    zahtev
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.zauzeto.set('');
          this.slanjePromenjeno.emit(false);
        }),
      )
      .subscribe({
        next: (rezultat) => this.potvrda.set(uspeh(rezultat)),
        error: (error: unknown) => {
          const payload: unknown = error instanceof HttpErrorResponse ? error.error : undefined;
          const detail =
            payload && typeof payload === 'object' && 'detail' in payload
              ? payload.detail
              : undefined;
          this.greska.set(
            typeof detail === 'string' ? detail : `${radnja} nije uspelo. Pokušajte ponovo.`,
          );
        },
      });
  }
}

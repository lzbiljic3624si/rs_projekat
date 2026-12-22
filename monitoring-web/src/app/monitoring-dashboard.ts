import { DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse, httpResource } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { form, FormField, pattern, required } from '@angular/forms/signals';
import { finalize } from 'rxjs';
import { ExamPreparation } from './exam-preparation';
import { NazivRokaPipe } from './naziv-roka.pipe';
import { SkolskaGodinaPipe } from './skolska-godina.pipe';

interface ImenovaniIzbor {
  id: number;
  naziv: string;
}

interface Rok extends ImenovaniIzbor {
  skolskaGodina: number;
  vrsta: Termin['vrsta'];
  datumPocetka: string | null;
  datumKraja: string | null;
}

interface Termin {
  id: number;
  vrsta: 'ISPIT' | 'KOLOKVIJUM';
  ucionica: ImenovaniIzbor | null;
  datum: string;
  vremePocetka: string;
  vremeKraja: string;
}

interface StudentNaTerminu {
  student: {
    id: number;
    ime: string;
    prezime: string;
    smer: string;
    brIndeksa: string;
  };
  status: StatusRada | null;
}

type StatusRada = 'PREUZET' | 'PREDAT' | 'OCENJEN';
type KljucGrupe = StatusRada | 'NIJE';

interface MonitoringResponse {
  ukupnoPrijavljenih: number;
  preuzeli: number;
  predali: number;
  josRade: number;
  pregledani: number;
  studenti: StudentNaTerminu[];
}

// Nastavnicki pregled ucionice, termina i statusa studenata.
@Component({
  selector: 'app-monitoring-dashboard',
  imports: [DatePipe, ExamPreparation, FormField, NazivRokaPipe, SkolskaGodinaPipe],
  templateUrl: './monitoring-dashboard.html',
})
export class MonitoringDashboard {
  private readonly naslov = viewChild.required<ElementRef<HTMLHeadingElement>>('naslov');
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);

  // Izbor ucionice, predmeta, roka i termina koji nastavnik prati.
  protected readonly ucionice = httpResource<ImenovaniIzbor[]>(() => '/api/ucionice');
  private readonly zaduzenja = httpResource<{ predmet: ImenovaniIzbor }[]>(
    () => '/api/predaje-predmet/moji',
  );
  protected readonly rokovi = httpResource<Rok[]>(() => '/api/rokovi');
  protected readonly predmeti = computed(() => {
    if (!this.zaduzenja.hasValue()) return [];
    const predmeti = this.zaduzenja.value().map(({ predmet }) => [predmet.id, predmet] as const);
    return Array.from(new Map(predmeti).values());
  });

  protected readonly ucionicaId = signal('');
  protected readonly predmetId = signal('');
  protected readonly rokId = signal('');
  protected readonly termini = httpResource<Termin[]>(() => {
    const predmetId = this.predmetId();
    const rokId = this.rokId();
    if (predmetId && rokId) return { url: '/api/termini', params: { predmetId, rokId } };
    return undefined;
  });
  protected readonly terminiUcionice = computed(() => {
    const id = Number(this.ucionicaId());
    if (!id || !this.termini.hasValue()) return [];
    return this.termini.value().filter((termin) => termin.ucionica?.id === id);
  });
  protected readonly terminId = linkedSignal({
    source: this.terminiUcionice,
    computation: (termini, previous): string => {
      const id = previous?.value ?? '';
      return termini.some((termin) => String(termin.id) === id) ? id : '';
    },
  });
  protected readonly prikaziPripremu = signal(false);
  protected readonly vrstaTermina = computed(() =>
    this.terminiUcionice().find((termin) => String(termin.id) === this.terminId())?.vrsta ?? 'ISPIT',
  );
  protected readonly pripremaRadi = signal(false);
  protected readonly dodavanjeTermina = signal(false);
  protected readonly zakazivanje = signal(false);
  protected readonly greskaTermina = signal('');
  private readonly noviTermin = signal({ datum: '', vremePocetak: '', vremeKraja: '' });
  protected readonly poljaTermina = form(this.noviTermin, (polja) => {
    required(polja.datum);
    required(polja.vremePocetak);
    required(polja.vremeKraja);
    pattern(polja.vremePocetak, /^(?:[01]\d|2[0-3]):[0-5]\d$/);
    pattern(polja.vremeKraja, /^(?:[01]\d|2[0-3]):[0-5]\d$/);
  });
  // REST podaci za izabrani termin: broj radova i status svakog studenta.
  protected readonly monitoring = httpResource<MonitoringResponse>(() => {
    const id = this.terminId();
    return id ? `/api/monitoring/termin/${id}` : undefined;
  });
  protected readonly greskaMonitoringa = computed(() => {
    const greska = this.monitoring.error();
    if (greska instanceof HttpErrorResponse && greska.status === 403) {
      return 'Nemate pristup monitoringu za ovaj termin.';
    }
    return 'Podaci za termin trenutno nisu dostupni. Pokušajte ponovo.';
  });
  protected readonly izboriSeUcitavaju = computed(
    () => this.ucionice.isLoading() || this.zaduzenja.isLoading() || this.rokovi.isLoading(),
  );
  protected readonly greskaIzbora = computed(
    () => this.ucionice.error() || this.zaduzenja.error() || this.rokovi.error(),
  );
  protected readonly statusRada = {
    PREUZET: 'Još radi',
    PREDAT: 'Predat',
    OCENJEN: 'Ocenjen',
  };
  // Automatsko osvezavanje prikaza bez rucnog ucitavanja stranice.
  protected readonly osvezavanjeSekundi = 5;

  // Redosled table: prvo oni kojima treba pažnja, pa tok rada.
  private readonly redosledGrupa: { kljuc: KljucGrupe; naziv: string }[] = [
    { kljuc: 'NIJE', naziv: 'Nisu preuzeli' },
    { kljuc: 'PREUZET', naziv: 'Rade' },
    { kljuc: 'PREDAT', naziv: 'Predali' },
    { kljuc: 'OCENJEN', naziv: 'Ocenjeni' },
  ];
  // Broji studente bez rada, u radu, sa predajom i sa ocenom.
  protected readonly grupe = computed(() => {
    const studenti = this.monitoring.hasValue() ? this.monitoring.value().studenti : [];
    return this.redosledGrupa.map((grupa) => ({
      ...grupa,
      broj: studenti.filter((red) => (red.status ?? 'NIJE') === grupa.kljuc).length,
    }));
  });
  // Jedna sortirana lista (ne tbody po grupi) da red zadrži isti DOM čvor kad promeni status.
  protected readonly sortiraniStudenti = computed(() => {
    if (!this.monitoring.hasValue()) return [];
    const mesto = (red: StudentNaTerminu) =>
      this.redosledGrupa.findIndex((grupa) => grupa.kljuc === (red.status ?? 'NIJE'));
    return this.monitoring
      .value()
      .studenti.map((red, i) => ({ red, i, mesto: mesto(red) }))
      .sort((a, b) => a.mesto - b.mesto || a.i - b.i)
      .map(({ red }, i, svi) => ({
        ...red,
        kljucGrupe: (red.status ?? 'NIJE') as KljucGrupe,
        pocetakGrupe: i > 0 && svi[i - 1].mesto !== svi[i].mesto,
      }));
  });

  // Studenti kojima se status promenio od poslednjeg pogleda profesora.
  protected readonly izmenjeni = signal<ReadonlySet<number>>(new Set());
  private prethodniStatusi = new Map<number, StatusRada | null>();

  protected readonly izborOtvoren = linkedSignal(() => !this.terminId());
  protected readonly izabrano = computed(() => {
    const naziv = <T extends { id: number }>(lista: T[] | undefined, id: string) =>
      lista?.find((stavka) => String(stavka.id) === id);
    return {
      ucionica: naziv(this.ucionice.value(), this.ucionicaId())?.naziv,
      predmet: naziv(this.predmeti(), this.predmetId())?.naziv,
      rok: naziv(this.rokovi.value(), this.rokId()),
      termin: naziv(this.terminiUcionice(), this.terminId()),
    };
  });
  private readonly prvoPolje = viewChild.required<ElementRef<HTMLSelectElement>>('ucionica');

  constructor() {
    afterNextRender(() => this.naslov().nativeElement.focus());
    // Na svakih pet sekundi ponovo trazi status iz REST API-ja.
    effect((cleanup) => {
      if (!this.terminId()) return;

      const interval = setInterval(() => {
        if (!this.monitoring.isLoading()) this.monitoring.reload();
      }, this.osvezavanjeSekundi * 1_000);
      cleanup(() => clearInterval(interval));
    });
    effect(() => {
      this.terminId();
      untracked(() => {
        this.prethodniStatusi = new Map();
        this.izmenjeni.set(new Set());
      });
    });
    effect(() => {
      if (!this.monitoring.hasValue()) return;
      const studenti = this.monitoring.value().studenti;
      untracked(() => {
        const nove = new Set(this.izmenjeni());
        for (const { student, status } of studenti) {
          const ranije = this.prethodniStatusi.get(student.id);
          if (ranije !== undefined && ranije !== status) nove.add(student.id);
        }
        this.prethodniStatusi = new Map(studenti.map((red) => [red.student.id, red.status]));
        this.izmenjeni.set(nove);
      });
    });
  }

  protected oznaciVidjeno() {
    this.izmenjeni.set(new Set());
  }

  protected promeniTermin() {
    this.izborOtvoren.set(true);
    setTimeout(() => this.prvoPolje().nativeElement.focus());
  }

  // Nastavnik moze da zakaze nov termin iz veb aplikacije.
  protected zakaziTermin(event: SubmitEvent) {
    event.preventDefault();
    const { rok } = this.izabrano();
    const ucionica = this.ucionice.value()?.find(({ id }) => String(id) === this.ucionicaId());
    if (!rok || !ucionica || !this.termini.hasValue() || !this.poljaTermina().valid() || this.zakazivanje()) return;
    const podaci = this.noviTermin();
    this.greskaTermina.set('');
    this.zakazivanje.set(true);
    this.http.post<number>('/api/termini', {
      ...podaci,
      ucionicaId: ucionica.id,
      predmetId: Number(this.predmetId()),
      rokId: rok.id,
    }).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.zakazivanje.set(false)),
    ).subscribe({
      next: (id) => {
        this.termini.update((termini) => [...(termini ?? []), {
          id, ucionica, vrsta: rok.vrsta, datum: podaci.datum,
          vremePocetka: podaci.vremePocetak, vremeKraja: podaci.vremeKraja,
        }]);
        this.terminId.set(String(id));
        this.dodavanjeTermina.set(false);
        this.noviTermin.set({ datum: '', vremePocetak: '', vremeKraja: '' });
        this.izborOtvoren.set(false);
        this.prikaziPripremu.set(true);
        setTimeout(() => this.naslov().nativeElement.focus());
      },
      error: (error: HttpErrorResponse) =>
        this.greskaTermina.set(error.error?.detail || 'Termin nije sačuvan. Pokušajte ponovo.'),
    });
  }

  protected ponoviUcitavanjeIzbora() {
    for (const izbor of [this.ucionice, this.zaduzenja, this.rokovi]) {
      if (izbor.error()) izbor.reload();
    }
  }
}

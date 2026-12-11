import { DatePipe } from '@angular/common';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { MonitoringSession } from './monitoring-session';
import { ExamPreparation } from './exam-preparation';

interface ImenovaniIzbor {
  id: number;
  naziv: string;
}

interface Rok extends ImenovaniIzbor {
  skolskaGodina: number;
}

interface Termin {
  id: number;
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
  status: 'PREUZET' | 'PREDAT' | 'OCENJEN' | null;
}

interface MonitoringResponse {
  ukupnoPrijavljenih: number;
  preuzeli: number;
  predali: number;
  josRade: number;
  pregledani: number;
  studenti: StudentNaTerminu[];
}

@Component({
  selector: 'app-monitoring-dashboard',
  imports: [DatePipe, ExamPreparation],
  templateUrl: './monitoring-dashboard.html',
})
export class MonitoringDashboard {
  protected readonly sesija = inject(MonitoringSession);
  private readonly naslov = viewChild.required<ElementRef<HTMLHeadingElement>>('naslov');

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
  protected readonly pripremaRadi = signal(false);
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
  protected readonly osvezavanjeSekundi = 5;

  constructor() {
    afterNextRender(() => this.naslov().nativeElement.focus());
    effect((cleanup) => {
      if (!this.terminId()) return;

      const interval = setInterval(() => {
        if (!this.monitoring.isLoading()) this.monitoring.reload();
      }, this.osvezavanjeSekundi * 1_000);
      cleanup(() => clearInterval(interval));
    });
  }

  protected ponoviUcitavanjeIzbora() {
    for (const izbor of [this.ucionice, this.zaduzenja, this.rokovi]) {
      if (izbor.error()) izbor.reload();
    }
  }
}

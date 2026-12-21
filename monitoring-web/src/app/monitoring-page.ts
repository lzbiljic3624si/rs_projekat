import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  afterRenderEffect,
  Component,
  computed,
  linkedSignal,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { email, form, FormField, required } from '@angular/forms/signals';
import { finalize } from 'rxjs';
import { MonitoringDashboard } from './monitoring-dashboard';
import { SuperadminRok } from './superadmin-rok';
import { LoginResponse, loginUrl, MonitoringSession } from './monitoring-session';

// Prijava nastavnika i ulaz u veb monitoring.
@Component({
  selector: 'app-monitoring-page',
  imports: [FormField, MonitoringDashboard, SuperadminRok],
  templateUrl: './monitoring-page.html',
})
export class MonitoringPage {
  protected readonly sesija = inject(MonitoringSession);
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  private readonly naslovPrijave = viewChild<ElementRef<HTMLHeadingElement>>('naslovPrijave');
  private readonly podaci = signal({ email: '', lozinka: '' });
  protected readonly prijava = form(this.podaci, (polja) => {
    required(polja.email);
    email(polja.email);
    required(polja.lozinka);
  });
  protected readonly slanje = signal(false);
  protected readonly vidiMonitoring = computed(() => {
    const prijava = this.sesija.aktivna();
    return prijava?.uloga === 'PROFESOR' || (prijava?.uloga === 'SUPERADMIN' && !!prijava.profesor);
  });
  protected readonly vidiRok = computed(() => this.sesija.aktivna()?.uloga === 'SUPERADMIN');
  protected readonly ekran = linkedSignal<'monitoring' | 'rok'>(() =>
    this.vidiMonitoring() ? 'monitoring' : 'rok',
  );

  constructor() {
    afterRenderEffect(() => this.naslovPrijave()?.nativeElement.focus());
  }

  // Prijava nastavnika pre prikaza podataka o polaganju.
  protected prijavi(event: SubmitEvent) {
    event.preventDefault();
    if (!this.prijava().valid() || this.slanje()) return;

    this.slanje.set(true);
    this.sesija.poruka.set('');
    this.http
      .post<LoginResponse>(loginUrl, this.podaci())
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.slanje.set(false)),
      )
      .subscribe({
        next: (prijava) => {
          this.podaci.update((podaci) => ({ ...podaci, lozinka: '' }));
          if (prijava.uloga === 'PROFESOR' || prijava.uloga === 'SUPERADMIN') {
            this.sesija.prijavi(prijava);
          } else {
            this.sesija.poruka.set('Pristup imaju profesori i superadmin.');
          }
        },
        error: (error: unknown) => {
          const pogresniPodaci = error instanceof HttpErrorResponse && error.status === 401;
          this.sesija.poruka.set(
            pogresniPodaci
              ? 'Mejl ili lozinka nisu ispravni.'
              : 'Prijava trenutno nije dostupna. Pokušajte ponovo.',
          );
        },
      });
  }
}

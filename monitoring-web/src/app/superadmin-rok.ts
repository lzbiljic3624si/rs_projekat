import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { form, FormField, pattern, required } from '@angular/forms/signals';
import { finalize } from 'rxjs';
import { SkolskaGodinaPipe } from './skolska-godina.pipe';

interface RokResponse {
  id: number;
  naziv: string;
  skolskaGodina: number;
  vrsta: 'ISPIT' | 'KOLOKVIJUM';
  repoPutanja: string;
}

@Component({
  selector: 'app-superadmin-rok',
  imports: [FormField, SkolskaGodinaPipe],
  template: `
    <main class="container dashboard admin">
      <div class="page-head">
        <div>
          <h1 #naslov tabindex="-1">Novi rok</h1>
          <p class="text-secondary mb-0">
            Kreirajte rok i njegov privatni početni repozitorijum na GitHub-u.
          </p>
        </div>
      </div>

      <form class="surface selection" novalidate (submit)="kreiraj($event)">
        <div class="admin-fields">
          <div>
            <label for="vrsta-roka" class="form-label">Vrsta roka</label>
            <select id="vrsta-roka" class="form-select" [formField]="polja.vrsta">
              <option value="ISPIT">Ispit</option>
              <option value="KOLOKVIJUM">Kolokvijum</option>
            </select>
          </div>
          <div>
            <label for="naziv-roka" class="form-label">Naziv</label>
            <input
              id="naziv-roka"
              class="form-control"
              aria-describedby="naziv-pomoc"
              [class.is-invalid]="pokusano() && polja.naziv().invalid()"
              [attr.aria-invalid]="pokusano() && polja.naziv().invalid()"
              [formField]="polja.naziv"
              [placeholder]="podaci().vrsta === 'ISPIT' ? 'januar' : '1'"
            />
            <div id="naziv-pomoc" class="form-text">
              {{ podaci().vrsta === 'ISPIT' ? 'Mesec, npr. januar.' : 'Broj kolokvijuma, npr. 1.' }}
            </div>
          </div>
          <div>
            <label for="skolska-godina" class="form-label">Školska godina</label>
            <input
              id="skolska-godina"
              class="form-control"
              aria-describedby="godina-pomoc"
              [class.is-invalid]="pokusano() && polja.skolskaGodina().invalid()"
              [attr.aria-invalid]="pokusano() && polja.skolskaGodina().invalid()"
              [formField]="polja.skolskaGodina"
              placeholder="2026/27"
            />
            <div id="godina-pomoc" class="form-text">Oblik: 2026/27.</div>
          </div>
        </div>

        @if (pokusano() && !polja().valid()) {
          <p class="text-danger mt-3 mb-0" role="alert">
            Popunite naziv i školsku godinu u obliku 2026/27.
          </p>
        }
        @if (greska(); as poruka) {
          <p class="alert alert-danger mt-3 mb-0" role="alert">{{ poruka }}</p>
        }
        <div class="mt-4">
          <button type="submit" class="btn btn-primary" [disabled]="slanje()">
            {{ slanje() ? 'Kreiranje je u toku…' : 'Kreiraj rok i repozitorijum' }}
          </button>
        </div>
      </form>

      @if (napravljen(); as rok) {
        <section class="surface results created" role="status" aria-labelledby="naslov-roka">
          <h2 id="naslov-roka">
            {{ rok.vrsta === 'ISPIT' ? 'Ispitni rok' : 'Kolokvijum' }} {{ rok.naziv }} je kreiran
          </h2>
          <dl class="created-facts">
            <div>
              <dt>Školska godina</dt>
              <dd>{{ rok.skolskaGodina | skolskaGodina }}</dd>
            </div>
            <div>
              <dt>Repozitorijum</dt>
              <dd>
                <a [href]="rok.repoPutanja" target="_blank" rel="noopener noreferrer"
                  >{{ rok.repoPutanja }}<span class="visually-hidden"> (otvara se u novom prozoru)</span></a
                >
              </dd>
            </div>
          </dl>
        </section>
      }
    </main>
  `,
})
export class SuperadminRok {
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly podaci = signal({ vrsta: 'ISPIT' as 'ISPIT' | 'KOLOKVIJUM', naziv: '', skolskaGodina: '' });
  protected readonly polja = form(this.podaci, (polja) => {
    required(polja.naziv);
    required(polja.skolskaGodina);
    pattern(polja.skolskaGodina, /^\d{4}\/\d{2}$/);
  });
  protected readonly slanje = signal(false);
  protected readonly greska = signal('');
  protected readonly napravljen = signal<RokResponse | null>(null);
  protected readonly pokusano = signal(false);
  private readonly naslov = viewChild.required<ElementRef<HTMLHeadingElement>>('naslov');

  constructor() {
    afterNextRender(() => this.naslov().nativeElement.focus());
  }

  protected kreiraj(event: SubmitEvent) {
    event.preventDefault();
    this.pokusano.set(true);
    if (!this.polja().valid() || this.slanje()) return;
    this.slanje.set(true);
    this.greska.set('');
    this.napravljen.set(null);
    this.http.post<RokResponse>('/api/superadmin/rokovi', this.podaci())
      .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.slanje.set(false)))
      .subscribe({
        next: (rok) => this.napravljen.set(rok),
        error: (error: unknown) => {
          const detail = error instanceof HttpErrorResponse && typeof error.error?.detail === 'string'
            ? error.error.detail : 'Rok i repozitorijum trenutno ne mogu da se kreiraju.';
          this.greska.set(detail);
        },
      });
  }
}

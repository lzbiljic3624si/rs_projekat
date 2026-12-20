import { DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse, httpResource } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { form, FormField, pattern, required } from '@angular/forms/signals';
import { finalize } from 'rxjs';
import { SkolskaGodinaPipe } from './skolska-godina.pipe';
import { NazivRokaPipe } from './naziv-roka.pipe';

interface RokResponse {
  id: number;
  naziv: string;
  skolskaGodina: number;
  vrsta: 'ISPIT' | 'KOLOKVIJUM';
  repoPutanja: string;
  datumPocetka: string | null;
  datumKraja: string | null;
}

const rokoviUrl = '/api/superadmin/rokovi';

@Component({
  selector: 'app-superadmin-rok',
  imports: [DatePipe, FormField, NazivRokaPipe, SkolskaGodinaPipe],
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
          <div>
            <label for="pocetak-roka" class="form-label">Datum početka roka</label>
            <input id="pocetak-roka" type="date" class="form-control" [formField]="polja.datumPocetka" />
          </div>
          <div>
            <label for="kraj-roka" class="form-label">Datum završetka roka</label>
            <input id="kraj-roka" type="date" class="form-control" [formField]="polja.datumKraja" />
          </div>
        </div>

        @if (pokusano() && !polja().valid()) {
          <p class="text-danger mt-3 mb-0" role="alert">
            Popunite naziv, školsku godinu u obliku 2026/27 i oba datuma.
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
              <dt>Trajanje roka</dt>
              <dd>{{ rok.datumPocetka | date: 'dd.MM.yyyy.' }} – {{ rok.datumKraja | date: 'dd.MM.yyyy.' }}</dd>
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

      <section class="surface selection mt-4" aria-labelledby="naslov-datuma">
        <h2 id="naslov-datuma" class="h5">Postojeći rokovi</h2>
        <button type="button" class="btn btn-outline-secondary" [attr.aria-expanded]="urediDatume()"
          [attr.aria-controls]="urediDatume() ? 'datumi-postojecih-rokova' : null"
          [disabled]="cuvanjeDatuma()" (click)="urediDatume.set(!urediDatume())">
          {{ urediDatume() ? 'Zatvori izmenu' : 'Uredi datume roka' }}
        </button>
        @if (urediDatume()) {
          <div id="datumi-postojecih-rokova" class="mt-3">
            @if (rokovi.error()) {
              <p role="alert">Učitavanje rokova nije uspelo.</p>
              <button type="button" class="btn btn-outline-secondary" (click)="rokovi.reload()">Pokušaj ponovo</button>
            } @else if (rokovi.isLoading()) {
              <p role="status">Učitavanje rokova…</p>
            } @else if (rokovi.value()?.length) {
              <form (submit)="sacuvajDatume($event)">
                <fieldset [disabled]="cuvanjeDatuma()">
                  <div class="admin-fields">
                    <div>
                      <label for="postojeci-rok" class="form-label">Rok</label>
                      <select id="postojeci-rok" #rokIzbor class="form-select" [value]="izabraniRokId()"
                        (change)="izaberiRok(rokIzbor.value)">
                        <option value="">Izaberite rok</option>
                        @for (rok of rokovi.value(); track rok.id) {
                          <option [value]="rok.id">{{ rok | nazivRoka }} · {{ rok.skolskaGodina | skolskaGodina }}</option>
                        }
                      </select>
                    </div>
                    @if (izabraniRokId()) {
                      <div>
                        <label for="postojeci-pocetak" class="form-label">Datum početka roka</label>
                        <input id="postojeci-pocetak" type="date" class="form-control" [formField]="poljaDatuma.datumPocetka" />
                      </div>
                      <div>
                        <label for="postojeci-kraj" class="form-label">Datum završetka roka</label>
                        <input id="postojeci-kraj" type="date" class="form-control" [formField]="poljaDatuma.datumKraja" />
                      </div>
                    }
                  </div>
                  @if (izabraniRokId()) {
                    <button type="submit" class="btn btn-primary mt-3" [disabled]="!poljaDatuma().valid()">Sačuvaj datume</button>
                  }
                </fieldset>
              </form>
              @if (greskaDatuma(); as poruka) {
                <p class="alert alert-danger mt-3 mb-0" role="alert">{{ poruka }}</p>
              }
              @if (datumiSacuvani()) {
                <p class="alert alert-success mt-3 mb-0" role="status">Datumi roka su sačuvani.</p>
              }
            } @else {
              <p>Nema unetih rokova.</p>
            }
          </div>
        }
      </section>
    </main>
  `,
})
export class SuperadminRok {
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly podaci = signal({
    vrsta: 'ISPIT' as 'ISPIT' | 'KOLOKVIJUM', naziv: '', skolskaGodina: '',
    datumPocetka: '', datumKraja: '',
  });
  protected readonly polja = form(this.podaci, (polja) => {
    required(polja.naziv);
    required(polja.skolskaGodina);
    pattern(polja.skolskaGodina, /^\d{4}\/\d{2}$/);
    required(polja.datumPocetka);
    required(polja.datumKraja);
  });
  protected readonly slanje = signal(false);
  protected readonly greska = signal('');
  protected readonly napravljen = signal<RokResponse | null>(null);
  protected readonly pokusano = signal(false);
  private readonly naslov = viewChild.required<ElementRef<HTMLHeadingElement>>('naslov');
  protected readonly urediDatume = signal(false);
  protected readonly rokovi = httpResource<RokResponse[]>(() => this.urediDatume() ? rokoviUrl : undefined);
  protected readonly izabraniRokId = signal('');
  private readonly datumi = linkedSignal(() => {
    const rok = this.rokovi.value()?.find(({ id }) => String(id) === this.izabraniRokId());
    return { datumPocetka: rok?.datumPocetka ?? '', datumKraja: rok?.datumKraja ?? '' };
  });
  protected readonly poljaDatuma = form(this.datumi, (polja) => {
    required(polja.datumPocetka);
    required(polja.datumKraja);
  });
  protected readonly cuvanjeDatuma = signal(false);
  protected readonly greskaDatuma = signal('');
  protected readonly datumiSacuvani = signal(false);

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
    this.http.post<RokResponse>(rokoviUrl, this.podaci())
      .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.slanje.set(false)))
      .subscribe({
        next: (rok) => {
          this.napravljen.set(rok);
          if (this.urediDatume()) this.rokovi.reload();
        },
        error: (error: unknown) => {
          const detail = error instanceof HttpErrorResponse && typeof error.error?.detail === 'string'
            ? error.error.detail : 'Rok i repozitorijum trenutno ne mogu da se kreiraju.';
          this.greska.set(detail);
        },
      });
  }

  protected izaberiRok(id: string) {
    this.izabraniRokId.set(id);
    this.greskaDatuma.set('');
    this.datumiSacuvani.set(false);
  }

  protected sacuvajDatume(event: SubmitEvent) {
    event.preventDefault();
    const id = this.izabraniRokId();
    if (!id || !this.poljaDatuma().valid() || this.cuvanjeDatuma()) return;
    this.cuvanjeDatuma.set(true);
    this.greskaDatuma.set('');
    this.datumiSacuvani.set(false);
    this.http.put<RokResponse>(`${rokoviUrl}/${id}/datumi`, this.datumi())
      .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.cuvanjeDatuma.set(false)))
      .subscribe({
        next: (rok) => {
          this.rokovi.update((rokovi) => rokovi?.map((stavka) => stavka.id === rok.id ? rok : stavka));
          if (this.napravljen()?.id === rok.id) this.napravljen.set(rok);
          this.datumiSacuvani.set(true);
        },
        error: (error: HttpErrorResponse) =>
          this.greskaDatuma.set(error.error?.detail || 'Datumi nisu sačuvani. Pokušajte ponovo.'),
      });
  }
}

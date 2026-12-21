import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { effect, inject, Service, signal } from '@angular/core';
import { tap } from 'rxjs';

export interface LoginResponse {
  token: string;
  istice: string;
  uloga: 'PROFESOR' | 'STUDENT' | 'SUPERADMIN';
  profesor?: boolean;
}

export const loginUrl = '/api/auth/login';

// Cuvanje sesije nastavnika i automatska odjava po isteku tokena.
@Service()
export class MonitoringSession {
  private readonly prijava = signal<LoginResponse | null>(null);
  readonly aktivna = this.prijava.asReadonly();
  readonly poruka = signal('');

  constructor() {
    effect((cleanup) => {
      const prijava = this.prijava();
      if (!prijava) return;

      const timeout = setTimeout(
        () => this.odjavi('Sesija je istekla. Prijavite se ponovo.'),
        Date.parse(prijava.istice) - Date.now(),
      );
      cleanup(() => clearTimeout(timeout));
    });
  }

  prijavi(prijava: LoginResponse) {
    this.poruka.set('');
    this.prijava.set(prijava);
  }

  odjavi(poruka = '') {
    this.poruka.set(poruka);
    this.prijava.set(null);
  }
}

// Dodaje token svakom REST zahtevu veb aplikacije.
export const authInterceptor: HttpInterceptorFn = (request, next) => {
  if (!request.url.startsWith('/api/') || request.url === loginUrl) return next(request);

  const session = inject(MonitoringSession);
  const prijava = session.aktivna();
  if (!prijava) return next(request);

  return next(request.clone({ setHeaders: { Authorization: `Bearer ${prijava.token}` } })).pipe(
    tap({
      error: (error: unknown) => {
        if (
          error instanceof HttpErrorResponse &&
          error.status === 401 &&
          session.aktivna() === prijava
        ) {
          session.odjavi('Sesija više nije važeća. Prijavite se ponovo.');
        }
      },
    }),
  );
};

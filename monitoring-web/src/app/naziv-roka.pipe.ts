import { Pipe, PipeTransform } from '@angular/core';

@Pipe({ name: 'nazivRoka' })
export class NazivRokaPipe implements PipeTransform {
  transform(rok: { naziv: string; vrsta?: 'ISPIT' | 'KOLOKVIJUM' } | undefined): string {
    if (!rok) return '';
    return rok.vrsta === 'KOLOKVIJUM' && !/^kolokvijum\b/i.test(rok.naziv)
      ? `Kolokvijum ${rok.naziv}` : rok.naziv;
  }
}

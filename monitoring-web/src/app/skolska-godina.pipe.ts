import { Pipe, PipeTransform } from '@angular/core';

/** Početnu godinu (2026) prikazuje kao školsku godinu (2026/27). */
@Pipe({ name: 'skolskaGodina' })
export class SkolskaGodinaPipe implements PipeTransform {
  transform(godina: number | null | undefined): string {
    if (godina == null) return '';
    return `${godina}/${String((godina + 1) % 100).padStart(2, '0')}`;
  }
}

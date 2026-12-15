package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.exceptions.ConflictException;
import com.inzinjeri.rs_projekat.exceptions.ForbiddenException;
import com.inzinjeri.rs_projekat.exceptions.ResourceNotFoundException;
import com.inzinjeri.rs_projekat.model.*;
import com.inzinjeri.rs_projekat.repositories.*;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;

import java.util.List;
import java.util.Optional;
import java.time.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class PrijavaServiceTest {
    private final PrijavljenStudentRepository prijave = mock(PrijavljenStudentRepository.class);
    private final StudentRepository studenti = mock(StudentRepository.class);
    private final GrupaRepository grupe = mock(GrupaRepository.class);
    private final PredmetRepository predmetRepo = mock(PredmetRepository.class);
    private final RokRepository rokRepo = mock(RokRepository.class);
    private final TerminRepository terminRepo = mock(TerminRepository.class);
    private final PredajePredmetRepository predmeti = mock(PredajePredmetRepository.class);
    private final PrijavaService service = new PrijavaService(prijave, studenti, grupe, predmeti,
            mock(com.inzinjeri.rs_projekat.repositories.RadRepository.class),
            Clock.fixed(Instant.parse("2030-06-15T07:00:00Z"), ZoneId.of("Europe/Belgrade")),
            predmetRepo, rokRepo, terminRepo);
    private final Authentication studentAuth = auth("student@test.rs", "ROLE_STUDENT");
    private final Authentication profesorAuth = auth("profesor@test.rs", "ROLE_PROFESOR");

    @Test
    void studentPotvrdjujePostojecuPrijavu() {
        PrijavljenStudent prijava = new PrijavljenStudent();
        prijava.setId(8L);
        prijava.setGrupa(grupa());
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa()));
        when(prijave.getStudentByEmail(studentAuth.getName())).thenReturn(List.of(prijava));
        assertEquals(8L, service.prijaviSe(3L, studentAuth));
        assertEquals(8L, service.prijaviSe(3L, studentAuth));
        verify(prijave, never()).save(any());
    }

    @Test
    void prijavljeniStudentMozeDaIzabereDruguGrupuIstogPredmetaIRoka() {
        PrijavljenStudent prijava = new PrijavljenStudent();
        prijava.setId(8L);
        prijava.setGrupa(grupa());
        Grupa druga = grupa(); druga.setId(9L);
        when(grupe.findById(9L)).thenReturn(Optional.of(druga));
        when(prijave.getStudentByEmail(studentAuth.getName())).thenReturn(List.of(prijava));
        assertEquals(8L, service.prijaviSe(9L, studentAuth));
        Grupa drugiRok = grupa(); drugiRok.setId(10L);
        Rok rok = new Rok(); rok.setId(2L); drugiRok.getTermin().setRok(rok);
        when(grupe.findById(10L)).thenReturn(Optional.of(drugiRok));
        assertThrows(ForbiddenException.class, () -> service.prijaviSe(10L, studentAuth));
        verify(prijave, never()).save(any());
    }

    @Test
    void profesorUnosiSpisakZaPredmetIRokBezGrupe() {
        Predmet predmet = new Predmet(); predmet.setId(4L);
        Rok rok = new Rok(); rok.setId(1L);
        Student student = new Student(); student.setId(7L);
        when(predmeti.getPredmetiZaPredavaca(profesorAuth.getName())).thenReturn(List.of(veza()));
        when(predmetRepo.findById(4L)).thenReturn(Optional.of(predmet));
        when(rokRepo.findById(1L)).thenReturn(Optional.of(rok));
        when(studenti.findByEmailIgnoreCase("student@test.rs")).thenReturn(Optional.of(student));

        service.dodajNaSpisakPredmeta(4L, 1L, List.of("student@test.rs"), profesorAuth);
        var upis = org.mockito.ArgumentCaptor.forClass(List.class);
        verify(prijave).saveAllAndFlush(upis.capture());
        PrijavljenStudent prijava = (PrijavljenStudent) upis.getValue().getFirst();
        assertEquals(student, prijava.getStudent());
        assertEquals(predmet, prijava.getPredmet());
        assertEquals(rok, prijava.getRok());
        assertNull(prijava.getGrupa());
        assertThrows(ForbiddenException.class,
                () -> service.dodajNaSpisakPredmeta(4L, 1L, List.of("student@test.rs"), studentAuth));
    }

    @Test
    void profesorMozeDaUkloniPogresanUpisPreIspita() {
        PrijavljenStudent prijava = new PrijavljenStudent();
        prijava.setStudent(new Student());
        Predmet predmet = new Predmet(); predmet.setId(4L); prijava.setPredmet(predmet);
        Rok rok = new Rok(); rok.setId(1L); prijava.setRok(rok);
        when(prijave.findById(8L)).thenReturn(Optional.of(prijava));
        when(predmeti.getPredmetiZaPredavaca(profesorAuth.getName())).thenReturn(List.of(veza()));
        service.obrisi(8L, profesorAuth);
        verify(prijave).delete(prijava);
        assertThrows(ForbiddenException.class, () -> service.obrisi(8L, studentAuth));
    }

    @Test
    void stariGrupniUnosNeZaobilaziPocetakIspitaIstogPredmetaIRoka() {
        Grupa grupa = grupa();
        Termin raniji = grupa().getTermin();
        raniji.setVremePocetak(LocalTime.of(8, 0));
        raniji.setVremeKraj(LocalTime.of(8, 30));
        when(grupe.findByIdZaIzmenu(3L)).thenReturn(Optional.of(grupa));
        when(predmeti.getPredmetiZaPredavaca(profesorAuth.getName())).thenReturn(List.of(veza()));
        when(terminRepo.pronadjiPoPredmetuIRoku(4L, 1L)).thenReturn(List.of(raniji));
        assertThrows(ConflictException.class,
                () -> service.dodajNaSpisak(3L, List.of("student@test.rs"), profesorAuth));
        verify(prijave, never()).saveAllAndFlush(any());
    }

    @Test
    void profesorVidiPrijaveZaSvojuGrupu() {
        Grupa grupa = grupa();
        PrijavljenStudent prijava = new PrijavljenStudent();
        prijava.setId(8L);
        prijava.setGrupa(grupa);
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa));
        when(grupe.findByIdZaIzmenu(3L)).thenReturn(Optional.of(grupa));
        when(predmeti.getPredmetiZaPredavaca(profesorAuth.getName())).thenReturn(List.of(veza()));
        when(prijave.findByGrupa_Id(3L)).thenReturn(List.of(prijava));

        assertEquals(8L, service.prijavaZaGrupu(3L, profesorAuth).getFirst().getId());
    }

    @Test
    void mojePrijaveSuFiltriranePoEmailuStudenta() {
        Student student = new Student();
        PrijavljenStudent prijava = new PrijavljenStudent();
        when(studenti.pronadjiPoEmailu(studentAuth.getName())).thenReturn(Optional.of(student));
        when(prijave.getStudentByEmail(studentAuth.getName())).thenReturn(List.of(prijava));

        assertEquals(List.of(prijava), service.moje(studentAuth));
        verify(prijave).getStudentByEmail("student@test.rs");
        assertThrows(ForbiddenException.class, () -> service.moje(profesorAuth));
        verify(prijave, never()).getStudentByEmail(profesorAuth.getName());
    }

    @Test
    void nepostojeciPodaciINepotpunaGrupaSeOdbijaju() {
        assertThrows(ResourceNotFoundException.class, () -> service.prijaviSe(3L, studentAuth));
        assertThrows(ResourceNotFoundException.class,
                () -> service.dodajNaSpisak(3L, List.of(studentAuth.getName()), profesorAuth));
        assertThrows(ResourceNotFoundException.class, () -> service.prijavaZaGrupu(3L, profesorAuth));
        Grupa grupa = grupa();
        grupa.setTermin(null);
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa));
        when(grupe.findByIdZaIzmenu(3L)).thenReturn(Optional.of(grupa));
        assertThrows(ConflictException.class,
                () -> service.dodajNaSpisak(3L, List.of(studentAuth.getName()), profesorAuth));
        verify(prijave, never()).save(any());
    }

    @Test
    void tudjiProfesorNeVidiPrijaveGrupe() {
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa()));
        when(grupe.findByIdZaIzmenu(3L)).thenReturn(Optional.of(grupa()));
        assertThrows(ForbiddenException.class, () -> service.prijavaZaGrupu(3L, profesorAuth));
        assertThrows(ForbiddenException.class, () -> service.prijavaZaGrupu(3L, studentAuth));
        verify(prijave, never()).findByGrupa_Id(any());
    }

    private static Grupa grupa() {
        Predmet predmet = new Predmet();
        predmet.setId(4L);
        Termin termin = new Termin();
        termin.setPredmet(predmet);
        Rok rok = new Rok(); rok.setId(1L); termin.setRok(rok);
        termin.setDatum(LocalDate.of(2030, 6, 15));
        termin.setVremePocetak(LocalTime.of(10, 0));
        termin.setVremeKraj(LocalTime.of(12, 0));
        Grupa grupa = new Grupa();
        grupa.setId(3L);
        grupa.setTermin(termin);
        return grupa;
    }

    private static PredajePredmet veza() {
        PredajePredmet veza = new PredajePredmet();
        veza.setPredmet(grupa().getTermin().getPredmet());
        return veza;
    }

    private static Authentication auth(String email, String uloga) {
        return new UsernamePasswordAuthenticationToken(email, null, List.of(new SimpleGrantedAuthority(uloga)));
    }

}

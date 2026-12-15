package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.exceptions.ConflictException;
import com.inzinjeri.rs_projekat.exceptions.ForbiddenException;
import com.inzinjeri.rs_projekat.exceptions.ResourceNotFoundException;
import com.inzinjeri.rs_projekat.controllers.request.ZadatakRequest;
import com.inzinjeri.rs_projekat.model.*;
import com.inzinjeri.rs_projekat.repositories.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class ZadatakServiceTest {
    private final ZadatakRepository zadaci = mock(ZadatakRepository.class);
    private final GrupaRepository grupe = mock(GrupaRepository.class);
    private final StudentRepository studenti = mock(StudentRepository.class);
    private final PrijavljenStudentRepository prijave = mock(PrijavljenStudentRepository.class);
    private final PredajePredmetRepository predaje = mock(PredajePredmetRepository.class);
    private final ZadatakService service = new ZadatakService(zadaci, grupe, studenti, prijave, predaje,
            mock(RadRepository.class), Clock.fixed(Instant.parse("2030-06-15T08:30:00Z"), ZoneId.of("Europe/Belgrade")), mock(GitHubService.class), mock(RokRepository.class));
    private final Authentication student = auth("student@test.rs", "ROLE_STUDENT");
    private final Authentication profesor = auth("profesor@test.rs", "ROLE_PROFESOR");

    @Test
    void prijavljenStudentVidiZadatakGrupeBezOdobrenja() {
        Grupa grupa = grupa();
        Student studentModel = new Student();
        studentModel.setId(2L);
        Zadatak zadatak = new Zadatak();
        zadatak.setId(9L);
        zadatak.setNaziv("Prvi zadatak");
        zadatak.setGrupa(grupa);
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa));
        when(studenti.pronadjiPoEmailu(student.getName())).thenReturn(Optional.of(studentModel));
        when(prijave.existsByStudent_IdAndGrupa_Termin_Predmet_IdAndGrupa_Termin_Rok_Id(2L, 4L, 1L)).thenReturn(true);
        when(zadaci.pronadjiPoGrupi(3L)).thenReturn(Optional.of(zadatak));

        var odgovor = service.zaGrupu(3L, student);
        assertEquals(9L, odgovor.getId());
        assertEquals("Prvi zadatak", odgovor.getNaziv());
        assertEquals(3L, odgovor.getGrupa().getId());
    }

    @ParameterizedTest
    @CsvSource({"10:31", "09:59"})
    void studentNeVidiPutanjuZadatkaVanPrvihTridesetMinuta(String pocetak) {
        Grupa grupa = grupa();
        grupa.getTermin().setVremePocetak(LocalTime.parse(pocetak));
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa));
        Student studentModel = new Student();
        studentModel.setId(2L);
        when(studenti.pronadjiPoEmailu(student.getName())).thenReturn(Optional.of(studentModel));
        when(prijave.existsByStudent_IdAndGrupa_Termin_Predmet_IdAndGrupa_Termin_Rok_Id(2L, 4L, 1L)).thenReturn(true);

        assertThrows(ConflictException.class, () -> service.zaGrupu(3L, student));
        verify(zadaci, never()).pronadjiPoGrupi(any());
    }

    @Test
    void profesorVidiZadatakPreTermina() {
        Grupa grupa = grupa();
        grupa.getTermin().setVremePocetak(LocalTime.of(11, 0));
        Zadatak zadatak = new Zadatak();
        zadatak.setGrupa(grupa);
        zadatak.setRepoPutanja("https://github.com/test/zadatak");
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa));
        when(predaje.getPredmetiZaPredavaca(profesor.getName())).thenReturn(List.of(veza()));
        when(zadaci.pronadjiPoGrupi(3L)).thenReturn(Optional.of(zadatak));

        assertEquals("https://github.com/test/zadatak", service.zaGrupu(3L, profesor).getRepoPutanja());
    }

    @Test
    void korisnikBezStudentskogNalogaNeVidiZadatak() {
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa()));
        assertThrows(ForbiddenException.class, () -> service.zaGrupu(3L, student));
        verify(zadaci, never()).pronadjiPoGrupi(any());
    }

    @Test
    void profesorPredmetaDodajeZadatak() {
        Grupa grupa = grupa();
        ZadatakRequest request = request();
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa));
        when(predaje.getPredmetiZaPredavaca(profesor.getName())).thenReturn(List.of(veza()));
        when(zadaci.save(any())).thenAnswer(call -> {
            Zadatak zadatak = call.getArgument(0);
            zadatak.setId(9L);
            return zadatak;
        });

        assertEquals(9L, service.dodaj(request, profesor));
        verify(zadaci).save(argThat(zadatak -> zadatak.getGrupa() == grupa
                && "Prvi zadatak".equals(zadatak.getNaziv())
                && "https://github.com/test/zadatak".equals(zadatak.getRepoPutanja())));
    }

    @Test
    void tudjiProfesorIStudentNeMoguDaDodajuZadatak() {
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa()));
        assertThrows(ForbiddenException.class, () -> service.dodaj(request(), profesor));
        when(predaje.getPredmetiZaPredavaca(student.getName())).thenReturn(List.of(veza()));
        assertThrows(ForbiddenException.class, () -> service.dodaj(request(), student));
        verify(zadaci, never()).save(any());
    }

    @Test
    void duplikatPutanjeZadatkaSeOdbija() {
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa()));
        when(predaje.getPredmetiZaPredavaca(profesor.getName())).thenReturn(List.of(veza()));
        when(zadaci.existsByRepoPutanja("https://github.com/test/zadatak")).thenReturn(true);

        assertThrows(ConflictException.class, () -> service.dodaj(request(), profesor));
        verify(zadaci, never()).save(any());
    }

    @Test
    void grupaBezZadatkaVraca404() {
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa()));
        when(predaje.getPredmetiZaPredavaca(profesor.getName())).thenReturn(List.of(veza()));

        assertThrows(ResourceNotFoundException.class, () -> service.zaGrupu(3L, profesor));
    }

    @Test
    void grupaMozeDaImaSamoJedanZadatak() {
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa()));
        when(predaje.getPredmetiZaPredavaca(profesor.getName())).thenReturn(List.of(veza()));
        when(zadaci.existsByGrupa_Id(3L)).thenReturn(true);

        assertThrows(ConflictException.class, () -> service.dodaj(request(), profesor));
        verify(zadaci, never()).save(any());
    }

    @Test
    void nepostojecaGrupaINepotpunaVezaSeOdbijaju() {
        assertThrows(ResourceNotFoundException.class, () -> service.zaGrupu(3L, profesor));
        assertThrows(ResourceNotFoundException.class, () -> service.dodaj(request(), profesor));
        Grupa grupa = grupa();
        grupa.setTermin(null);
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa));
        assertThrows(ConflictException.class, () -> service.zaGrupu(3L, profesor));
        assertThrows(ConflictException.class, () -> service.dodaj(request(), profesor));
        verify(zadaci, never()).save(any());
    }

    @Test
    void postojeciStudentBezPrijaveNemaPristup() {
        Student studentModel = new Student();
        studentModel.setId(2L);
        when(grupe.findById(3L)).thenReturn(Optional.of(grupa()));
        when(studenti.pronadjiPoEmailu(student.getName())).thenReturn(Optional.of(studentModel));
        assertThrows(ForbiddenException.class, () -> service.zaGrupu(3L, student));
        verify(zadaci, never()).pronadjiPoGrupi(any());
    }

    private static ZadatakRequest request() {
        ZadatakRequest request = new ZadatakRequest();
        request.setNaziv("Prvi zadatak");
        request.setGrupaId(3L);
        request.setRepoPutanja("https://github.com/test/zadatak");
        return request;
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

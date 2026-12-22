package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.controllers.request.PoeniNaLinijiRequest;
import com.inzinjeri.rs_projekat.exceptions.BadRequestException;
import com.inzinjeri.rs_projekat.exceptions.ConflictException;
import com.inzinjeri.rs_projekat.exceptions.ForbiddenException;
import com.inzinjeri.rs_projekat.model.Rad;
import com.inzinjeri.rs_projekat.model.StatusRada;
import com.inzinjeri.rs_projekat.repositories.PoeniNaLinijiRepository;
import com.inzinjeri.rs_projekat.repositories.RadRepository;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class PoeniNaLinijiServiceTest {
    private final PoeniNaLinijiRepository poeni = mock(PoeniNaLinijiRepository.class);
    private final RadRepository radovi = mock(RadRepository.class);
    private final PristupService pristup = mock(PristupService.class);
    private final PoeniNaLinijiService service = new PoeniNaLinijiService(poeni, radovi, pristup);
    private final Authentication profesor = new UsernamePasswordAuthenticationToken("profesor@example.com", null);

    @Test
    void profesorUpisujePoeneSamoPredatomRadu() {
        var rad = new Rad();
        rad.setStatus(StatusRada.PREDAT);
        when(pristup.profesorPredajePredmetRada(profesor, 9L)).thenReturn(true);
        when(radovi.findByIdZaIzmenu(9L)).thenReturn(Optional.of(rad));
        when(poeni.save(any())).thenAnswer(call -> call.getArgument(0));

        var unos = service.dodaj(9L, new PoeniNaLinijiRequest("src/Main.java", 7, 2.5), profesor);
        assertSame(rad, unos.getRad());
        assertEquals("src/Main.java", unos.getPutanjaFajla());
        assertEquals(7, unos.getBrojLinije());
        assertEquals(2.5, unos.getPoeni());
        assertThrows(BadRequestException.class,
                () -> service.dodaj(9L, new PoeniNaLinijiRequest("src/Main.java", 7, Double.NaN), profesor));
        rad.setStatus(StatusRada.OCENJEN);
        assertThrows(ConflictException.class,
                () -> service.dodaj(9L, new PoeniNaLinijiRequest("src/Main.java", 7, 1.0), profesor));
    }

    @Test
    void studentVidiPoeneTekPosleKrajaOcenjivanja() {
        var student = new UsernamePasswordAuthenticationToken("student@example.com", null);
        var rad = new Rad();
        rad.setStatus(StatusRada.PREDAT);
        when(radovi.findById(9L)).thenReturn(Optional.of(rad));
        when(pristup.studentJeVlasnikRada(student, 9L)).thenReturn(true);
        assertEquals(List.of(), service.zaRad(9L, student));
        verify(poeni, never()).findByRad_IdOrderByPutanjaFajlaAscBrojLinijeAsc(9L);

        rad.setStatus(StatusRada.OCENJEN);
        assertEquals(List.of(), service.zaRad(9L, student));
        verify(poeni).findByRad_IdOrderByPutanjaFajlaAscBrojLinijeAsc(9L);
        assertThrows(ForbiddenException.class, () -> service.zaRad(9L, profesor));
    }
}

package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.model.*;
import com.inzinjeri.rs_projekat.repositories.PrijavljenStudentRepository;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class PravoPolaganjaTest {
    private final PrijavljenStudentRepository prijave = mock(PrijavljenStudentRepository.class);

    @Test
    void ispitProveravaPredmetIRokNeIzabranuGrupu() {
        Grupa grupa = grupa(VrstaProvere.ISPIT);
        when(prijave.existsByStudent_IdAndGrupa_Termin_Predmet_IdAndGrupa_Termin_Rok_Id(7L, 4L, 1L))
                .thenReturn(true);
        assertTrue(PravoPolaganja.ima(prijave, 7L, grupa));
        assertFalse(PravoPolaganja.ima(prijave, 8L, grupa));
        when(prijave.existsByStudent_IdAndPredmet_IdAndRok_Id(8L, 4L, 1L)).thenReturn(true);
        assertTrue(PravoPolaganja.ima(prijave, 8L, grupa));
    }

    @Test
    void kolokvijumNeTraziPrijavu() {
        assertTrue(PravoPolaganja.ima(prijave, 7L, grupa(VrstaProvere.KOLOKVIJUM)));
        verifyNoInteractions(prijave);
    }

    private static Grupa grupa(VrstaProvere vrsta) {
        Predmet predmet = new Predmet(); predmet.setId(4L);
        Rok rok = new Rok(); rok.setId(1L);
        Termin termin = new Termin(); termin.setPredmet(predmet); termin.setRok(rok); termin.setVrsta(vrsta);
        Grupa grupa = new Grupa(); grupa.setId(3L); grupa.setTermin(termin);
        return grupa;
    }
}

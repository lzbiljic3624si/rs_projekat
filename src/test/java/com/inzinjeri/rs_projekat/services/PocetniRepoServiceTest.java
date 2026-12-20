package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.controllers.request.PocetniRokRequest;
import com.inzinjeri.rs_projekat.controllers.request.DatumiRokaRequest;
import com.inzinjeri.rs_projekat.exceptions.BadRequestException;
import com.inzinjeri.rs_projekat.exceptions.ConflictException;
import com.inzinjeri.rs_projekat.model.Rok;
import com.inzinjeri.rs_projekat.model.VrstaProvere;
import com.inzinjeri.rs_projekat.repositories.RokRepository;
import com.inzinjeri.rs_projekat.repositories.TerminRepository;
import org.junit.jupiter.api.Test;
import java.time.LocalDate;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class PocetniRepoServiceTest {
    private final RokRepository rokovi = mock(RokRepository.class);
    private final GitHubService github = mock(GitHubService.class);
    private final TerminRepository termini = mock(TerminRepository.class);
    private final PocetniRepoService service = new PocetniRepoService(rokovi, github, termini);
    private final LocalDate pocetak = LocalDate.of(2027, 1, 10);
    private final LocalDate kraj = LocalDate.of(2027, 1, 25);

    @Test
    void kreiraRepoSaNormalizovanimNazivom() {
        when(rokovi.saveAndFlush(any())).thenAnswer(call -> call.getArgument(0));
        when(github.createPrivateRepository("ispit-januar-2026-27"))
                .thenReturn("https://github.com/owner/ispit-januar-2026-27");
        Rok rok = service.kreiraj(new PocetniRokRequest(VrstaProvere.ISPIT, " Januar ", "2026/27", pocetak, kraj));
        assertEquals("Januar", rok.getNaziv());
        assertEquals(2026, rok.getSkolskaGodina());
        assertEquals(VrstaProvere.ISPIT, rok.getVrsta());
        assertEquals(pocetak, rok.getDatumPocetka());
        assertEquals(kraj, rok.getDatumKraja());
        assertEquals("https://github.com/owner/ispit-januar-2026-27", rok.getRepoPutanja());
        verify(rokovi, times(2)).saveAndFlush(any());
    }

    @Test
    void neispravnaGodinaIDuplikatNePozivajuGitHub() {
        assertThrows(BadRequestException.class, () -> service.kreiraj(
                new PocetniRokRequest(VrstaProvere.ISPIT, "januar", "2026/28", pocetak, kraj)));
        assertThrows(BadRequestException.class, () -> service.kreiraj(
                new PocetniRokRequest(VrstaProvere.ISPIT, "januar", "2026/27", kraj, pocetak)));
        when(rokovi.existsByNazivAndSkolskaGodina("januar", 2026)).thenReturn(true);
        assertThrows(ConflictException.class, () -> service.kreiraj(
                new PocetniRokRequest(VrstaProvere.ISPIT, "januar", "2026/27", pocetak, kraj)));
        verifyNoInteractions(github);
        verify(rokovi, never()).saveAndFlush(any());
    }

    @Test
    void izmenaDatumaMoraObuhvatitiZakazaneTermine() {
        Rok rok = new Rok();
        when(rokovi.findByIdZaIzmenu(1L)).thenReturn(Optional.of(rok));
        when(termini.postojiVanRoka(1L, pocetak, kraj)).thenReturn(true);
        assertThrows(ConflictException.class,
                () -> service.izmeniDatume(1L, new DatumiRokaRequest(pocetak, kraj)));
        doReturn(false).when(termini).postojiVanRoka(1L, pocetak, kraj);
        assertSame(rok, service.izmeniDatume(1L, new DatumiRokaRequest(pocetak, kraj)));
        assertTrue(rok.obuhvata(pocetak));
        assertTrue(rok.obuhvata(kraj));
        assertFalse(rok.obuhvata(kraj.plusDays(1)));
    }
}

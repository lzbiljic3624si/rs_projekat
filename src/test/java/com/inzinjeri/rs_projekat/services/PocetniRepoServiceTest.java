package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.controllers.request.PocetniRokRequest;
import com.inzinjeri.rs_projekat.exceptions.BadRequestException;
import com.inzinjeri.rs_projekat.exceptions.ConflictException;
import com.inzinjeri.rs_projekat.model.Rok;
import com.inzinjeri.rs_projekat.model.VrstaProvere;
import com.inzinjeri.rs_projekat.repositories.RokRepository;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class PocetniRepoServiceTest {
    private final RokRepository rokovi = mock(RokRepository.class);
    private final GitHubService github = mock(GitHubService.class);
    private final PocetniRepoService service = new PocetniRepoService(rokovi, github);

    @Test
    void kreiraRepoSaNormalizovanimNazivom() {
        when(rokovi.saveAndFlush(any())).thenAnswer(call -> call.getArgument(0));
        when(github.createPrivateRepository("ispit-januar-2026-27"))
                .thenReturn("https://github.com/owner/ispit-januar-2026-27");
        Rok rok = service.kreiraj(new PocetniRokRequest(VrstaProvere.ISPIT, " Januar ", "2026/27"));
        assertEquals("Januar", rok.getNaziv());
        assertEquals(2026, rok.getSkolskaGodina());
        assertEquals(VrstaProvere.ISPIT, rok.getVrsta());
        assertEquals("https://github.com/owner/ispit-januar-2026-27", rok.getRepoPutanja());
        verify(rokovi, times(2)).saveAndFlush(any());
    }

    @Test
    void neispravnaGodinaIDuplikatNePozivajuGitHub() {
        assertThrows(BadRequestException.class, () -> service.kreiraj(
                new PocetniRokRequest(VrstaProvere.ISPIT, "januar", "2026/28")));
        when(rokovi.existsByNazivAndSkolskaGodina("januar", 2026)).thenReturn(true);
        assertThrows(ConflictException.class, () -> service.kreiraj(
                new PocetniRokRequest(VrstaProvere.ISPIT, "januar", "2026/27")));
        verifyNoInteractions(github);
        verify(rokovi, never()).saveAndFlush(any());
    }
}

package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.controllers.request.PocetniRokRequest;
import com.inzinjeri.rs_projekat.controllers.request.DatumiRokaRequest;
import com.inzinjeri.rs_projekat.exceptions.BadRequestException;
import com.inzinjeri.rs_projekat.exceptions.ConflictException;
import com.inzinjeri.rs_projekat.exceptions.ResourceNotFoundException;
import com.inzinjeri.rs_projekat.model.Rok;
import com.inzinjeri.rs_projekat.model.VrstaProvere;
import com.inzinjeri.rs_projekat.repositories.RokRepository;
import com.inzinjeri.rs_projekat.repositories.TerminRepository;
import com.inzinjeri.rs_projekat.utils.GitHubFiles;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Locale;
import java.util.List;
import java.time.LocalDate;

@Service
@RequiredArgsConstructor
public class PocetniRepoService {
    private final RokRepository rokovi;
    private final GitHubService github;
    private final TerminRepository termini;

    @Transactional(readOnly = true)
    public List<Rok> rokovi() {
        return rokovi.findAll();
    }

    @Transactional
    public Rok izmeniDatume(Long id, DatumiRokaRequest request) {
        Rok rok = rokovi.findByIdZaIzmenu(id)
                .orElseThrow(() -> new ResourceNotFoundException("Rok ne postoji"));
        postaviDatume(rok, request.datumPocetka(), request.datumKraja());
        if (termini.postojiVanRoka(id, rok.getDatumPocetka(), rok.getDatumKraja())) {
            throw new ConflictException("Novi datumi roka moraju obuhvatiti sve postojeće termine");
        }
        return rok;
    }

    @Transactional
    public Rok kreiraj(PocetniRokRequest request) {
        int godina = Integer.parseInt(request.skolskaGodina().substring(0, 4));
        if (godina < 1900 || godina >= 9999
                || !request.skolskaGodina().substring(5).equals(String.format("%02d", (godina + 1) % 100))) {
            throw new BadRequestException("Skolska godina mora biti u obliku 2026/27");
        }
        String naziv = request.naziv().trim();
        if (rokovi.existsByNazivAndSkolskaGodina(naziv, godina)) {
            throw new ConflictException("Rok vec postoji");
        }
        Rok rok = new Rok();
        rok.setNaziv(naziv);
        rok.setSkolskaGodina(godina);
        rok.setVrsta(request.vrsta());
        postaviDatume(rok, request.datumPocetka(), request.datumKraja());
        rok = rokovi.saveAndFlush(rok);
        String tip = request.vrsta() == VrstaProvere.KOLOKVIJUM ? "kolokvijum" : "ispit";
        String repoNaziv = GitHubFiles.segment(tip + "-" + naziv + "-"
                + request.skolskaGodina().replace('/', '-'), "rok").toLowerCase(Locale.ROOT);
        rok.setRepoPutanja(github.createPrivateRepository(repoNaziv));
        return rokovi.saveAndFlush(rok);
    }

    private void postaviDatume(Rok rok, LocalDate pocetak, LocalDate kraj) {
        if (pocetak.isAfter(kraj)) {
            throw new BadRequestException("Početak roka mora biti pre kraja ili istog dana");
        }
        rok.setDatumPocetka(pocetak);
        rok.setDatumKraja(kraj);
    }
}

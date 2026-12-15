package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.controllers.request.PocetniRokRequest;
import com.inzinjeri.rs_projekat.exceptions.BadRequestException;
import com.inzinjeri.rs_projekat.exceptions.ConflictException;
import com.inzinjeri.rs_projekat.model.Rok;
import com.inzinjeri.rs_projekat.model.VrstaProvere;
import com.inzinjeri.rs_projekat.repositories.RokRepository;
import com.inzinjeri.rs_projekat.utils.GitHubFiles;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Locale;

@Service
@RequiredArgsConstructor
public class PocetniRepoService {
    private final RokRepository rokovi;
    private final GitHubService github;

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
        rok = rokovi.saveAndFlush(rok);
        String tip = request.vrsta() == VrstaProvere.KOLOKVIJUM ? "kolokvijum" : "ispit";
        String repoNaziv = GitHubFiles.segment(tip + "-" + naziv + "-"
                + request.skolskaGodina().replace('/', '-'), "rok").toLowerCase(Locale.ROOT);
        rok.setRepoPutanja(github.createPrivateRepository(repoNaziv));
        return rokovi.saveAndFlush(rok);
    }
}

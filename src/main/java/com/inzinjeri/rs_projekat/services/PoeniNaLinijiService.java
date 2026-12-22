package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.controllers.request.PoeniNaLinijiRequest;
import com.inzinjeri.rs_projekat.exceptions.BadRequestException;
import com.inzinjeri.rs_projekat.exceptions.ConflictException;
import com.inzinjeri.rs_projekat.exceptions.ForbiddenException;
import com.inzinjeri.rs_projekat.exceptions.ResourceNotFoundException;
import com.inzinjeri.rs_projekat.model.PoeniNaLiniji;
import com.inzinjeri.rs_projekat.model.StatusRada;
import com.inzinjeri.rs_projekat.repositories.PoeniNaLinijiRepository;
import com.inzinjeri.rs_projekat.repositories.RadRepository;
import com.inzinjeri.rs_projekat.utils.GitHubFiles;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Service
@RequiredArgsConstructor
public class PoeniNaLinijiService {
    private final PoeniNaLinijiRepository poeni;
    private final RadRepository radovi;
    private final PristupService pristup;

    @Transactional
    public PoeniNaLiniji dodaj(Long radId, PoeniNaLinijiRequest request, Authentication auth) {
        if (!pristup.profesorPredajePredmetRada(auth, radId)) throw new ForbiddenException("Profesor ne predaje ovaj predmet");
        var rad = radovi.findByIdZaIzmenu(radId).orElseThrow(() -> new ResourceNotFoundException("Rad ne postoji"));
        if (rad.getStatus() != StatusRada.PREDAT) throw new ConflictException("Poeni se dodeljuju predatom, neocenjenom radu");
        if (request.poeni() == null || !Double.isFinite(request.poeni()) || request.poeni() < 0) {
            throw new BadRequestException("Poeni moraju biti nenegativan broj");
        }
        if (request.brojLinije() == null || request.brojLinije() < 1) {
            throw new BadRequestException("Broj linije mora biti pozitivan");
        }
        var unos = new PoeniNaLiniji();
        unos.setRad(rad);
        unos.setPutanjaFajla(GitHubFiles.path(request.putanjaFajla()));
        unos.setBrojLinije(request.brojLinije());
        unos.setPoeni(request.poeni());
        return poeni.save(unos);
    }

    @Transactional(readOnly = true)
    public List<PoeniNaLiniji> zaRad(Long radId, Authentication auth) {
        var rad = radovi.findById(radId).orElseThrow(() -> new ResourceNotFoundException("Rad ne postoji"));
        if (pristup.profesorPredajePredmetRada(auth, radId)) {
            return poeni.findByRad_IdOrderByPutanjaFajlaAscBrojLinijeAsc(radId);
        }
        if (!pristup.studentJeVlasnikRada(auth, radId)) throw new ForbiddenException("Ovaj rad nije tvoj");
        return rad.getStatus() == StatusRada.OCENJEN
                ? poeni.findByRad_IdOrderByPutanjaFajlaAscBrojLinijeAsc(radId) : List.of();
    }

    @Transactional
    public void obrisi(Long id, Authentication auth) {
        var unos = poeni.findById(id).orElseThrow(() -> new ResourceNotFoundException("Poeni ne postoje"));
        if (!pristup.profesorPredajePredmetRada(auth, unos.getRad().getId())) {
            throw new ForbiddenException("Profesor ne predaje ovaj predmet");
        }
        var rad = radovi.findByIdZaIzmenu(unos.getRad().getId())
                .orElseThrow(() -> new ResourceNotFoundException("Rad ne postoji"));
        if (rad.getStatus() != StatusRada.PREDAT) throw new ConflictException("Ocenjen rad se ne menja");
        poeni.delete(unos);
    }
}

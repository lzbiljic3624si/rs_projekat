package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.exceptions.ConflictException;
import com.inzinjeri.rs_projekat.exceptions.ForbiddenException;
import com.inzinjeri.rs_projekat.exceptions.ResourceNotFoundException;
import com.inzinjeri.rs_projekat.model.Grupa;
import com.inzinjeri.rs_projekat.model.PrijavljenStudent;
import com.inzinjeri.rs_projekat.model.Student;
import com.inzinjeri.rs_projekat.model.Predmet;
import com.inzinjeri.rs_projekat.model.Rok;
import com.inzinjeri.rs_projekat.repositories.GrupaRepository;
import com.inzinjeri.rs_projekat.repositories.PredajePredmetRepository;
import com.inzinjeri.rs_projekat.repositories.PrijavljenStudentRepository;
import com.inzinjeri.rs_projekat.repositories.StudentRepository;
import com.inzinjeri.rs_projekat.repositories.RadRepository;
import com.inzinjeri.rs_projekat.repositories.PredmetRepository;
import com.inzinjeri.rs_projekat.repositories.RokRepository;
import com.inzinjeri.rs_projekat.repositories.TerminRepository;
import com.inzinjeri.rs_projekat.utils.VremeTermina;
import com.inzinjeri.rs_projekat.controllers.request.PrijavaEditRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;
import java.util.LinkedHashMap;
import java.util.Set;
import java.util.stream.Collectors;
import java.time.Clock;
import java.time.LocalDateTime;

/** Spisak prijavljenih i pravila za prijavu ili odjavu studenta. */
@Service
@RequiredArgsConstructor
public class PrijavaService {
    private final PrijavljenStudentRepository prijavljanStudentRepository;
    private final StudentRepository studentRepository;
    private final GrupaRepository grupaRepository;
    private final PredajePredmetRepository predajePredmetRepository;
    private final RadRepository radRepository;
    private final Clock clock;
    private final PredmetRepository predmetRepository;
    private final RokRepository rokRepository;
    private final TerminRepository terminRepository;

    @Transactional
    public PrijavljenStudent izmeni(Long id, PrijavaEditRequest request, Authentication auth) {
        PrijavljenStudent prijava = prijavaZaIzmenu(id, auth);
        if (prijava.getGrupa() == null) throw new ConflictException("Prijava nema grupu za izmenu");
        Grupa nova = grupaRepository.findByIdZaIzmenu(request.getGrupaId())
                .orElseThrow(() -> new ResourceNotFoundException("Grupa ne postoji"));
        predmetId(nova);
        proveriProfesora(auth, nova);
        if (!predmetId(prijava.getGrupa()).equals(predmetId(nova))
                || !rokId(prijava.getGrupa()).equals(rokId(nova))) {
            throw new ConflictException("Prijava ostaje u istom predmetu i roku");
        }
        VremeTermina.proveriPrePocetka(nova.getTermin(), LocalDateTime.now(clock));
        if (!prijava.getGrupa().getId().equals(nova.getId()) && prijavljanStudentRepository
                .existsByStudent_IdAndGrupa_Id(prijava.getStudent().getId(), nova.getId())) {
            throw new ConflictException("Student je vec prijavljen u novu grupu");
        }
        prijava.setGrupa(nova);
        return prijavljanStudentRepository.saveAndFlush(prijava);
    }

    @Transactional
    public void obrisi(Long id, Authentication auth) {
        PrijavljenStudent prijava = prijavaZaIzmenu(id, auth);
        prijavljanStudentRepository.delete(prijava);
        prijavljanStudentRepository.flush();
    }

    private PrijavljenStudent prijavaZaIzmenu(Long id, Authentication auth) {
        PrijavljenStudent prijava = prijavljanStudentRepository.findById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Prijava ne postoji"));
        if (prijava.getStudent() == null) {
            throw new ConflictException("Prijava nema studenta");
        }
        if (prijava.getGrupa() == null) {
            if (prijava.getPredmet() == null || prijava.getRok() == null) {
                throw new ConflictException("Prijava nema predmet ili rok");
            }
            Long predmetId = prijava.getPredmet().getId();
            Long rokId = prijava.getRok().getId();
            proveriProfesora(auth, predmetId);
            proveriPrePocetkaIspita(predmetId, rokId);
            if (radRepository.existsByStudent_IdAndZadatak_Grupa_Termin_Predmet_IdAndZadatak_Grupa_Termin_Rok_Id(
                    prijava.getStudent().getId(), predmetId, rokId)) {
                throw new ConflictException("Prijava ima preuzet rad");
            }
            return prijava;
        }
        boolean vlasnik = auth.getAuthorities().stream().anyMatch(a -> "ROLE_STUDENT".equals(a.getAuthority()))
                && auth.getName().equals(prijava.getStudent().getEmail());
        if (!vlasnik) {
            proveriProfesora(auth, prijava.getGrupa());
        }
        VremeTermina.proveriPrePocetka(prijava.getGrupa().getTermin(), LocalDateTime.now(clock));
        proveriPrePocetkaIspita(predmetId(prijava.getGrupa()), rokId(prijava.getGrupa()));
        if (radRepository.existsByStudent_IdAndZadatak_Grupa_Id(prijava.getStudent().getId(), prijava.getGrupa().getId())) {
            throw new ConflictException("Prijava ima preuzet rad");
        }
        return prijava;
    }

    @Transactional
    public void odjaviSe(Long grupaId, Authentication auth) {
        var student = studentRepository.pronadjiPoEmailu(auth.getName())
                .orElseThrow(() -> new ForbiddenException("Prijavljeni korisnik nije student"));
        var prijava = prijavljanStudentRepository.getStudentByEmail(auth.getName()).stream()
                .filter(p -> p.getGrupa() != null && grupaId.equals(p.getGrupa().getId())).findFirst()
                .orElseThrow(() -> new ResourceNotFoundException("Prijava ne postoji"));
        VremeTermina.proveriPrePocetka(prijava.getGrupa().getTermin(), LocalDateTime.now(clock));
        proveriPrePocetkaIspita(predmetId(prijava.getGrupa()), rokId(prijava.getGrupa()));
        if (radRepository.existsByStudent_IdAndZadatak_Grupa_Id(student.getId(), grupaId)) {
            throw new ConflictException("Odjava nije moguca nakon preuzimanja zadatka");
        }
        prijavljanStudentRepository.delete(prijava);
    }

    /** Student bira grupu; ovde se proverava spisak prijavljenih. */
    @Transactional(readOnly = true)
    public Long prijaviSe(Long grupaId, Authentication auth) {
        Grupa grupa = grupaRepository.findById(grupaId)
                .orElseThrow(() -> new ResourceNotFoundException("Grupa ne postoji"));
        if (grupa.getTermin() == null || grupa.getTermin().getPredmet() == null || grupa.getTermin().getRok() == null) {
            throw new ConflictException("Grupa nema predmet ili rok");
        }
        if (grupa.getTermin().jeKolokvijum()) return null;
        Long predmet = grupa.getTermin().getPredmet().getId();
        Long rok = grupa.getTermin().getRok().getId();
        return prijavljanStudentRepository.getStudentByEmail(auth.getName()).stream()
                .filter(prijava -> prijava.getPredmet() != null && prijava.getRok() != null
                        ? predmet.equals(prijava.getPredmet().getId()) && rok.equals(prijava.getRok().getId())
                        : prijava.getGrupa() != null && prijava.getGrupa().getTermin() != null
                        && prijava.getGrupa().getTermin().getPredmet() != null
                        && prijava.getGrupa().getTermin().getRok() != null
                        && predmet.equals(prijava.getGrupa().getTermin().getPredmet().getId())
                        && rok.equals(prijava.getGrupa().getTermin().getRok().getId()))
                .findFirst().map(PrijavljenStudent::getId)
                .orElseThrow(() -> new ForbiddenException("Student nije na spisku za ovaj predmet i rok"));
    }

    /** Nastavniku prikazuje jedinstven spisak prijavljenih za predmet i rok. */
    @Transactional(readOnly = true)
    public List<PrijavljenStudent> spisakZaPredmetIRok(Long predmetId, Long rokId, Authentication auth) {
        proveriProfesora(auth, predmetId);
        predmetRepository.findById(predmetId)
                .orElseThrow(() -> new ResourceNotFoundException("Predmet ne postoji"));
        rokRepository.findById(rokId)
                .orElseThrow(() -> new ResourceNotFoundException("Rok ne postoji"));
        Map<Long, PrijavljenStudent> spisak = new LinkedHashMap<>();
        for (PrijavljenStudent prijava : prijavljanStudentRepository
                .findByGrupa_Termin_Predmet_IdAndGrupa_Termin_Rok_Id(predmetId, rokId)) {
            spisak.putIfAbsent(prijava.getStudent().getId(), prijava);
        }
        for (PrijavljenStudent prijava : prijavljanStudentRepository.findByPredmet_IdAndRok_Id(predmetId, rokId)) {
            spisak.putIfAbsent(prijava.getStudent().getId(), prijava);
        }
        return List.copyOf(spisak.values());
    }

    /** Nastavnik unosi spisak studenata za predmet i rok. */
    @Transactional
    public List<PrijavljenStudent> dodajNaSpisakPredmeta(Long predmetId, Long rokId,
            List<String> emailovi, Authentication auth) {
        List<PrijavljenStudent> postojeci = spisakZaPredmetIRok(predmetId, rokId, auth);
        proveriPrePocetkaIspita(predmetId, rokId);
        Predmet predmet = predmetRepository.findById(predmetId).orElseThrow();
        Rok rok = rokRepository.findById(rokId).orElseThrow();
        Set<Long> prijavljeni = postojeci.stream().map(prijava -> prijava.getStudent().getId())
                .collect(Collectors.toSet());
        Map<Long, Student> studenti = new LinkedHashMap<>();
        for (String email : emailovi) {
            Student student = studentRepository.findByEmailIgnoreCase(email)
                    .orElseThrow(() -> new ResourceNotFoundException("Student nije pronađen: " + email));
            studenti.put(student.getId(), student);
        }
        prijavljanStudentRepository.saveAllAndFlush(studenti.values().stream()
                .filter(student -> !prijavljeni.contains(student.getId()))
                .map(student -> {
                    PrijavljenStudent prijava = new PrijavljenStudent();
                    prijava.setStudent(student);
                    prijava.setPredmet(predmet);
                    prijava.setRok(rok);
                    return prijava;
                }).toList());
        return spisakZaPredmetIRok(predmetId, rokId, auth);
    }

    /** Nastavnik unosi studente direktno u grupu polaganja. */
    @Transactional
    public List<PrijavljenStudent> dodajNaSpisak(Long grupaId, List<String> emailovi, Authentication auth) {
        Grupa grupa = grupaRepository.findByIdZaIzmenu(grupaId)
                .orElseThrow(() -> new ResourceNotFoundException("Grupa ne postoji"));
        proveriProfesora(auth, grupa);
        VremeTermina.proveriPrePocetka(grupa.getTermin(), LocalDateTime.now(clock));
        proveriPrePocetkaIspita(predmetId(grupa), rokId(grupa));
        Set<Long> prijavljeni = prijavljanStudentRepository.findByGrupa_Id(grupaId).stream()
                .map(prijava -> prijava.getStudent().getId()).collect(Collectors.toSet());
        Map<Long, Student> studenti = new LinkedHashMap<>();
        for (String email : emailovi) {
            Student student = studentRepository.findByEmailIgnoreCase(email)
                    .orElseThrow(() -> new ResourceNotFoundException("Student nije pronađen: " + email));
            studenti.put(student.getId(), student);
        }
        prijavljanStudentRepository.saveAllAndFlush(studenti.values().stream()
                .filter(student -> !prijavljeni.contains(student.getId()))
                .map(student -> {
                    PrijavljenStudent prijava = new PrijavljenStudent();
                    prijava.setStudent(student);
                    prijava.setGrupa(grupa);
                    return prijava;
                }).toList());
        return prijavljanStudentRepository.findByGrupa_Id(grupaId);
    }

    @Transactional(readOnly = true)
    public List<PrijavljenStudent> moje(Authentication auth) {
        studentRepository.pronadjiPoEmailu(auth.getName())
                .orElseThrow(() -> new ForbiddenException("Prijavljeni korisnik nije student"));

        return prijavljanStudentRepository.getStudentByEmail(auth.getName());
    }

    @Transactional(readOnly = true)
    public List<PrijavljenStudent> prijavaZaGrupu(Long grupaId, Authentication auth) {
        Grupa grupa = grupaRepository.findById(grupaId)
                .orElseThrow(() -> new ResourceNotFoundException("Grupa ne postoji"));
        proveriProfesora(auth, grupa);

        return prijavljanStudentRepository.findByGrupa_Id(grupaId);
    }

    private void proveriProfesora(Authentication auth, Grupa grupa) {
        proveriProfesora(auth, predmetId(grupa));
    }

    private void proveriProfesora(Authentication auth, Long idPredmeta) {
        if (auth.getAuthorities().stream().noneMatch(uloga -> "ROLE_PROFESOR".equals(uloga.getAuthority()))) {
            throw new ForbiddenException("Samo profesor moze da vidi spisak");
        }

        boolean predaje = predajePredmetRepository
                .getPredmetiZaPredavaca(auth.getName())
                .stream()
                .anyMatch(veza ->
                        veza.getPredmet() != null
                                && idPredmeta.equals(veza.getPredmet().getId())
                );

        if (!predaje) {
            throw new ForbiddenException("Profesor ne predaje predmet");
        }
    }

    private static Long predmetId(Grupa grupa) {
        if (grupa == null
                || grupa.getTermin() == null
                || grupa.getTermin().getPredmet() == null) {
            throw new ConflictException("Grupa ne postoji");
        }
        return grupa.getTermin().getPredmet().getId();
    }

    private static Long rokId(Grupa grupa) {
        if (grupa == null || grupa.getTermin() == null || grupa.getTermin().getRok() == null) {
            throw new ConflictException("Grupa nema ispitni rok");
        }
        return grupa.getTermin().getRok().getId();
    }

    private void proveriPrePocetkaIspita(Long predmetId, Long rokId) {
        for (var termin : terminRepository.pronadjiPoPredmetuIRoku(predmetId, rokId)) {
            if (!termin.jeKolokvijum()) VremeTermina.proveriPrePocetka(termin, LocalDateTime.now(clock));
        }
    }
}

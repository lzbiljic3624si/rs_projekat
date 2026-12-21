package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.controllers.response.MonitoringResponse;
import com.inzinjeri.rs_projekat.controllers.response.MonitoringResponse.StudentNaTerminu;
import com.inzinjeri.rs_projekat.exceptions.ResourceNotFoundException;
import com.inzinjeri.rs_projekat.model.StatusRada;
import com.inzinjeri.rs_projekat.repositories.PrijavljenStudentRepository;
import com.inzinjeri.rs_projekat.repositories.RadRepository;
import com.inzinjeri.rs_projekat.repositories.TerminRepository;
import com.inzinjeri.rs_projekat.utils.EntityMappers;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.Map;

/** Brojevi preuzetih i predatih radova i status svakog studenta. */
@Service
@RequiredArgsConstructor
public class MonitoringService {
    private final TerminRepository termini;
    private final PrijavljenStudentRepository prijave;
    private final RadRepository radovi;

    /** Priprema pregled prijavljenih studenata i napretka njihovih radova za jedan termin. */
    @Transactional(readOnly = true)
    public MonitoringResponse zaTermin(Long terminId) {
        // Nepostojeći termin prijavljujemo i kada za njega nema prijava ni radova.
        var termin = termini.findById(terminId)
                .orElseThrow(() -> new ResourceNotFoundException("Termin ne postoji"));

        // Ključ je ID studenta: svaki prijavljeni student ulazi u pregled samo jednom.
        // LinkedHashMap čuva redosled u kome su prijave pronađene.
        Map<Long, StudentNaTerminu> studenti = new LinkedHashMap<>();
        if (!termin.jeKolokvijum()) {
            prijave.findByGrupa_Termin_Id(terminId).forEach(prijava ->
                    studenti.putIfAbsent(prijava.getStudent().getId(),
                            new StudentNaTerminu(EntityMappers.toResponse(prijava.getStudent()), null)));
            if (termin.getPredmet() != null && termin.getRok() != null) {
                prijave.findByGrupa_Termin_Predmet_IdAndGrupa_Termin_Rok_Id(
                        termin.getPredmet().getId(), termin.getRok().getId())
                        .forEach(prijava -> studenti.putIfAbsent(prijava.getStudent().getId(),
                                new StudentNaTerminu(EntityMappers.toResponse(prijava.getStudent()), null)));
                prijave.findByPredmet_IdAndRok_Id(termin.getPredmet().getId(), termin.getRok().getId())
                        .forEach(prijava -> studenti.putIfAbsent(prijava.getStudent().getId(),
                                new StudentNaTerminu(EntityMappers.toResponse(prijava.getStudent()), null)));
            }
        }

        // Ako student ima više radova, prikazuje se njegov najdalji status:
        // PREUZET -> PREDAT -> OCENJEN. Rad bez prijavljenog studenta se preskače.
        radovi.findByZadatak_Grupa_Termin_Id(terminId).forEach(rad -> {
            Long studentId = rad.getStudent().getId();
            StudentNaTerminu prethodni = studenti.get(studentId);
            if (termin.jeKolokvijum() && prethodni == null) {
                studenti.put(studentId, new StudentNaTerminu(EntityMappers.toResponse(rad.getStudent()), rad.getStatus()));
            } else if (prethodni != null && (prethodni.status() == null
                    || rad.getStatus().ordinal() > prethodni.status().ordinal())) {
                studenti.put(studentId, new StudentNaTerminu(prethodni.student(), rad.getStatus()));
            }
        });

        // Brojači predstavljaju studente, a ne pojedinačne radove.
        // "Predali" uključuje i ocenjene, dok "još rade" obuhvata samo PREUZET.
        var lista = studenti.values().stream().toList();
        int preuzeli = (int) lista.stream().filter(s -> s.status() != null).count();
        int predali = (int) lista.stream().filter(s -> s.status() == StatusRada.PREDAT
                || s.status() == StatusRada.OCENJEN).count();
        int josRade = (int) lista.stream().filter(s -> s.status() == StatusRada.PREUZET).count();
        int pregledani = (int) lista.stream().filter(s -> s.status() == StatusRada.OCENJEN).count();
        return new MonitoringResponse(terminId, lista.size(), preuzeli, predali, josRade, pregledani, lista);
    }
}

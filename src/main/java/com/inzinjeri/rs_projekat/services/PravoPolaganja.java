package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.exceptions.ForbiddenException;
import com.inzinjeri.rs_projekat.model.Grupa;
import com.inzinjeri.rs_projekat.model.Rad;
import com.inzinjeri.rs_projekat.model.Termin;
import com.inzinjeri.rs_projekat.repositories.PrijavljenStudentRepository;
import com.inzinjeri.rs_projekat.repositories.RadRepository;

import java.time.LocalDateTime;

/** Zajednicka provera da li student sme da polaze i cita radove. */
final class PravoPolaganja {
    private PravoPolaganja() {}

    static void proveriPristupFajlovimaDrugogRada(RadRepository radovi, Rad rad, LocalDateTime sada) {
        if (radovi.postojiDrugiRadUToku(rad.getStudent().getId(), rad.getId(), sada.toLocalDate(), sada.toLocalTime())) {
            throw new ForbiddenException("Pregled drugih radova je dostupan posle završetka termina.");
        }
    }

    /** Za ispit trazi prijavu na spisku; kolokvijum ne koristi ispitni spisak. */
    static boolean ima(PrijavljenStudentRepository prijave, Long studentId, Grupa grupa) {
        Termin termin = grupa == null ? null : grupa.getTermin();
        if (termin == null || termin.getPredmet() == null || termin.getRok() == null) return false;
        if (termin.jeKolokvijum()) return true;
        Long predmetId = termin.getPredmet().getId();
        Long rokId = termin.getRok().getId();
        return prijave.existsByStudent_IdAndPredmet_IdAndRok_Id(studentId, predmetId, rokId)
                || prijave.existsByStudent_IdAndGrupa_Termin_Predmet_IdAndGrupa_Termin_Rok_Id(
                        studentId, predmetId, rokId);
    }
}

package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.model.StatusRada;
import com.inzinjeri.rs_projekat.repositories.RadRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.time.LocalDateTime;

/** Automatsko zakljucivanje radova po zavrsetku termina. */
@Component
@RequiredArgsConstructor
@Slf4j
public class PredajaPoIsteku {
    private final Clock clock;
    private final RadRepository radovi;
    private final RadService radService;

    @Scheduled(fixedDelay = 30_000, initialDelay = 30_000)
    public void zakljuciRadove() {
        var granica = LocalDateTime.now(clock).minusMinutes(5);
        for (Long id : radovi.istekliRadovi(StatusRada.PREUZET, granica.toLocalDate(), granica.toLocalTime())) {
            try {
                radService.predajIstekli(id);
            } catch (RuntimeException e) {
                log.warn("Rad {} nije automatski predat, sledi ponovni pokušaj", id, e);
            }
        }
    }

    @Scheduled(fixedDelay = 30_000, initialDelay = 30_000)
    public void objaviPotvrdjenePredaje() {
        for (Long id : radovi.predajeZaObjavu()) {
            try {
                radService.objaviPotvrdjenuPredaju(id);
            } catch (RuntimeException e) {
                log.warn("Predati rad {} nije objavljen na GitHub-u. Sledi ponovni pokušaj.", id, e);
            }
        }
    }
}

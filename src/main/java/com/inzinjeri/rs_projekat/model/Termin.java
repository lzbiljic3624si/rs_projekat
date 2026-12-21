package com.inzinjeri.rs_projekat.model;

import jakarta.persistence.*;
import lombok.Data;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.LocalDate;
import java.time.LocalTime;

/** Vreme, ucionica i vrsta jednog polaganja. */
@Entity
@Data
@Table(name="termin")
public class Termin {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private LocalDate datum;
    @Column(nullable = false)
    private LocalTime vremePocetak;
    @Column(nullable = false)
    private LocalTime vremeKraj;

    @ManyToOne
    @JoinColumn(name = "ucionica_id")
    private Ucionica ucionica;

    @ManyToOne
    @JoinColumn(name = "predmet_id")
    private Predmet predmet;

    @ManyToOne
    @JoinColumn(name = "rok_id")
    private Rok rok;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    private VrstaProvere vrsta;

    public boolean jeKolokvijum() {
        return efektivnaVrsta() == VrstaProvere.KOLOKVIJUM;
    }

    public VrstaProvere efektivnaVrsta() {
        return rok != null && rok.getVrsta() != null ? rok.getVrsta()
                : vrsta == null ? VrstaProvere.ISPIT : vrsta;
    }
}

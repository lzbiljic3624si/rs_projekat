package com.inzinjeri.rs_projekat.model;

import jakarta.persistence.*;
import lombok.Data;

/** Zapis da student ima pravo da polaze u predmetu, roku ili grupi. */
@Entity
@Data
@Table(name="prijavljenStudent", uniqueConstraints = {
        @UniqueConstraint(columnNames = {"student_id", "grupa_id"}),
        @UniqueConstraint(columnNames = {"student_id", "predmet_id", "rok_id"})})
public class PrijavljenStudent {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne
    @JoinColumn(name = "student_id")
    private Student student;

    @ManyToOne
    @JoinColumn(name = "grupa_id")
    private Grupa grupa;

    @ManyToOne
    @JoinColumn(name = "predmet_id")
    private Predmet predmet;

    @ManyToOne
    @JoinColumn(name = "rok_id")
    private Rok rok;
}

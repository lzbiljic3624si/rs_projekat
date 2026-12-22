package com.inzinjeri.rs_projekat.model;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.OnDelete;
import org.hibernate.annotations.OnDeleteAction;

@Entity
@Getter
@Setter
@Table(name = "poeni_na_liniji")
public class PoeniNaLiniji {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @OnDelete(action = OnDeleteAction.CASCADE)
    @JoinColumn(name = "rad_id", nullable = false)
    private Rad rad;

    @Column(name = "putanja_fajla", nullable = false, length = 500)
    private String putanjaFajla;

    @Column(name = "broj_linije", nullable = false)
    private Integer brojLinije;

    @Column(nullable = false)
    private Double poeni;
}

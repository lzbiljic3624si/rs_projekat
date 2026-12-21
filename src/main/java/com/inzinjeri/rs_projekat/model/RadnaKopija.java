package com.inzinjeri.rs_projekat.model;

import jakarta.persistence.*;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.OnDelete;
import org.hibernate.annotations.OnDeleteAction;

/** Sacuvana radna verzija projekta za nastavak rada na drugom racunaru. */
@Entity
@Getter
@NoArgsConstructor
public class RadnaKopija {
    @Id
    private Long id;

    @MapsId
    @OneToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "rad_id")
    @OnDelete(action = OnDeleteAction.CASCADE)
    private Rad rad;

    @Column(nullable = false, length = 36)
    private String revizija;

    @Lob
    @Column(nullable = false, columnDefinition = "MEDIUMBLOB")
    private byte[] arhiva;

    public RadnaKopija(Rad rad, String revizija, byte[] arhiva) {
        this.rad = rad;
        azuriraj(revizija, arhiva);
    }

    public void azuriraj(String revizija, byte[] arhiva) {
        this.revizija = revizija;
        this.arhiva = arhiva;
    }
}

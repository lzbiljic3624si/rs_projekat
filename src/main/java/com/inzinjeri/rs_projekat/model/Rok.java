package com.inzinjeri.rs_projekat.model;

import jakarta.persistence.*;
import lombok.Data;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Data
@Table(name="rok", uniqueConstraints = {
        @UniqueConstraint(columnNames = {"naziv", "skolskaGodina"}),
        @UniqueConstraint(name = "uk_rok_repo", columnNames = "repo_putanja")})
public class Rok {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private String naziv;
    @Column(nullable = false)
    private Integer skolskaGodina;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    private VrstaProvere vrsta;

    private String repoPutanja;
}

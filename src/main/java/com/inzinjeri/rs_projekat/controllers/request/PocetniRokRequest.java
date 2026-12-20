package com.inzinjeri.rs_projekat.controllers.request;

import com.inzinjeri.rs_projekat.model.VrstaProvere;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;

public record PocetniRokRequest(
        @NotNull VrstaProvere vrsta,
        @NotBlank @Size(max = 50) String naziv,
        @NotBlank @Pattern(regexp = "\\d{4}/\\d{2}") String skolskaGodina,
        @NotNull LocalDate datumPocetka,
        @NotNull LocalDate datumKraja) {}

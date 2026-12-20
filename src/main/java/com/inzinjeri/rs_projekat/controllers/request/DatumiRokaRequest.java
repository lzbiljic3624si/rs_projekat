package com.inzinjeri.rs_projekat.controllers.request;

import jakarta.validation.constraints.NotNull;
import java.time.LocalDate;

public record DatumiRokaRequest(@NotNull LocalDate datumPocetka, @NotNull LocalDate datumKraja) {}

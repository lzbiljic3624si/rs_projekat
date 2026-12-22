package com.inzinjeri.rs_projekat.controllers.request;

import jakarta.validation.constraints.*;

public record PoeniNaLinijiRequest(
        @NotBlank @Size(max = 500) String putanjaFajla,
        @NotNull @Positive Integer brojLinije,
        @NotNull @DecimalMin("0.0") Double poeni) {}

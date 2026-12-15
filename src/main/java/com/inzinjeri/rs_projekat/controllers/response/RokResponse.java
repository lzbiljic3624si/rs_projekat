package com.inzinjeri.rs_projekat.controllers.response;

import lombok.Data;

@Data
public class RokResponse {
    private Long id;
    private String naziv;
    private Integer skolskaGodina;
    private com.inzinjeri.rs_projekat.model.VrstaProvere vrsta;
    private String repoPutanja;
}

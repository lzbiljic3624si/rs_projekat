package com.inzinjeri.rs_projekat.controllers;

import com.inzinjeri.rs_projekat.controllers.request.PocetniRokRequest;
import com.inzinjeri.rs_projekat.controllers.request.DatumiRokaRequest;
import com.inzinjeri.rs_projekat.controllers.response.RokResponse;
import com.inzinjeri.rs_projekat.services.PocetniRepoService;
import com.inzinjeri.rs_projekat.utils.EntityMappers;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import java.util.List;

@RestController
@RequestMapping("/api/superadmin/rokovi")
@RequiredArgsConstructor
@PreAuthorize("hasRole('SUPERADMIN')")
public class PocetniRepoController {
    private final PocetniRepoService service;

    @GetMapping
    public List<RokResponse> svi() {
        return service.rokovi().stream().map(EntityMappers::toResponse).toList();
    }

    @PutMapping("/{id}/datumi")
    public RokResponse izmeniDatume(@PathVariable Long id, @Valid @RequestBody DatumiRokaRequest request) {
        return EntityMappers.toResponse(service.izmeniDatume(id, request));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public RokResponse kreiraj(@Valid @RequestBody PocetniRokRequest request) {
        return EntityMappers.toResponse(service.kreiraj(request));
    }
}

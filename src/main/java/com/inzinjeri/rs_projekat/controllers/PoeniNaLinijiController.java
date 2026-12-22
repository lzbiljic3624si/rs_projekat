package com.inzinjeri.rs_projekat.controllers;

import com.inzinjeri.rs_projekat.controllers.request.PoeniNaLinijiRequest;
import com.inzinjeri.rs_projekat.controllers.response.PoeniNaLinijiResponse;
import com.inzinjeri.rs_projekat.model.PoeniNaLiniji;
import com.inzinjeri.rs_projekat.services.PoeniNaLinijiService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/poeni-na-liniji")
@RequiredArgsConstructor
public class PoeniNaLinijiController {
    private final PoeniNaLinijiService service;

    @GetMapping("/rad/{radId}")
    @PreAuthorize("hasAnyRole('STUDENT', 'PROFESOR')")
    public List<PoeniNaLinijiResponse> zaRad(@PathVariable Long radId, Authentication auth) {
        return service.zaRad(radId, auth).stream().map(PoeniNaLinijiController::response).toList();
    }

    @PostMapping("/rad/{radId}")
    @ResponseStatus(HttpStatus.CREATED)
    @PreAuthorize("hasRole('PROFESOR')")
    public PoeniNaLinijiResponse dodaj(@PathVariable Long radId, @Valid @RequestBody PoeniNaLinijiRequest request,
                                       Authentication auth) {
        return response(service.dodaj(radId, request, auth));
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @PreAuthorize("hasRole('PROFESOR')")
    public void obrisi(@PathVariable Long id, Authentication auth) {
        service.obrisi(id, auth);
    }

    private static PoeniNaLinijiResponse response(PoeniNaLiniji unos) {
        return new PoeniNaLinijiResponse(unos.getId(), unos.getPutanjaFajla(), unos.getBrojLinije(), unos.getPoeni());
    }
}

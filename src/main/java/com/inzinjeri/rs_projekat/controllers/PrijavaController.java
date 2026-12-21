package com.inzinjeri.rs_projekat.controllers;

import com.inzinjeri.rs_projekat.controllers.response.PrijavljenStudentResponse;
import com.inzinjeri.rs_projekat.controllers.request.PrijavaEditRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;
import com.inzinjeri.rs_projekat.services.PrijavaService;
import com.inzinjeri.rs_projekat.utils.EntityMappers;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/** REST ulaz za spiskove i prijavu studenata na polaganje. */
@RestController
@RequestMapping("/api/prijave")
@RequiredArgsConstructor
@PreAuthorize("hasRole('STUDENT')")
public class PrijavaController {

    private final PrijavaService prijavaService;

    @PutMapping("/edit/{id}")
    @PreAuthorize("hasRole('PROFESOR')")
    public PrijavljenStudentResponse izmeni(@PathVariable Long id, @Valid @RequestBody PrijavaEditRequest request,
                                           Authentication auth) {
        return EntityMappers.toResponse(prijavaService.izmeni(id, request, auth));
    }

    @DeleteMapping("/delete/{id}")
    @PreAuthorize("hasAnyRole('STUDENT', 'PROFESOR')")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void obrisi(@PathVariable Long id, Authentication auth) {
        prijavaService.obrisi(id, auth);
    }

    @DeleteMapping("/grupa/{grupaId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void odjaviSe(@PathVariable Long grupaId, Authentication auth) {
        prijavaService.odjaviSe(grupaId, auth);
    }

    @PostMapping("/grupa/{grupaId}")
    public ResponseEntity<Long> prijaviSe(@PathVariable Long grupaId, Authentication auth) {
        Long prijavaId = prijavaService.prijaviSe(grupaId, auth);
        return prijavaId == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(prijavaId);
    }

    public record SpisakRequest(@NotEmpty @Size(max = 200) List<@NotBlank @Email String> emailovi) {}

    @GetMapping("/predmet/{predmetId}/rok/{rokId}")
    @PreAuthorize("@pristupService.profesorPredajePredmet(authentication, #predmetId)")
    public List<PrijavljenStudentResponse> spisakPredmeta(@PathVariable Long predmetId,
            @PathVariable Long rokId, Authentication auth) {
        return prijavaService.spisakZaPredmetIRok(predmetId, rokId, auth)
                .stream().map(EntityMappers::toResponse).toList();
    }

    @PostMapping("/predmet/{predmetId}/rok/{rokId}/spisak")
    @PreAuthorize("@pristupService.profesorPredajePredmet(authentication, #predmetId)")
    public List<PrijavljenStudentResponse> dodajNaSpisakPredmeta(@PathVariable Long predmetId,
            @PathVariable Long rokId, @Valid @RequestBody SpisakRequest request, Authentication auth) {
        return prijavaService.dodajNaSpisakPredmeta(predmetId, rokId, request.emailovi(), auth)
                .stream().map(EntityMappers::toResponse).toList();
    }

    @PostMapping("/grupa/{grupaId}/spisak")
    @PreAuthorize("@pristupService.profesorPredajePredmetGrupe(authentication, #grupaId)")
    public List<PrijavljenStudentResponse> dodajNaSpisak(@PathVariable Long grupaId,
            @Valid @RequestBody SpisakRequest request, Authentication auth) {
        return prijavaService.dodajNaSpisak(grupaId, request.emailovi(), auth)
                .stream().map(EntityMappers::toResponse).toList();
    }

    @GetMapping("/moje")
    public List<PrijavljenStudentResponse> moje(Authentication auth) {
        return prijavaService.moje(auth)
                .stream()
                .map(EntityMappers::toResponse)
                .toList();
    }

    @GetMapping("/grupa/{grupaId}")
    @PreAuthorize("@pristupService.profesorPredajePredmetGrupe(authentication, #grupaId)")
    public List<PrijavljenStudentResponse> prijaveZaGrupu(@PathVariable Long grupaId, Authentication auth) {
        return prijavaService.prijavaZaGrupu(grupaId, auth)
                .stream()
                .map(EntityMappers::toResponse)
                .toList();
    }

}

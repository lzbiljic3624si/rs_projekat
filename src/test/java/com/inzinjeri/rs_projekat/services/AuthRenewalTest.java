package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.config.SecurityConfig;
import com.inzinjeri.rs_projekat.config.SecurityProperties;
import com.inzinjeri.rs_projekat.exceptions.UnauthorizedException;
import com.inzinjeri.rs_projekat.model.Korisnik;
import com.inzinjeri.rs_projekat.model.Student;
import com.inzinjeri.rs_projekat.model.Uloga;
import com.inzinjeri.rs_projekat.repositories.KorisnikRepository;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jwt.Jwt;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AuthRenewalTest {
    @Test
    void obnovaCuvaIdentitetIRokSesijeIOdbijaIstekliToken() {
        var properties = new SecurityProperties("test-only-renewal-secret-at-least-32-bytes", Duration.ofHours(1), List.of());
        var config = new SecurityConfig();
        var key = config.jwtKey(properties);
        var repository = mock(KorisnikRepository.class);
        var passwords = mock(PasswordEncoder.class);
        var student = new Student();
        student.setId(7L);
        var account = new Korisnik();
        account.setId(1L);
        account.setStudent(student);
        account.setUloga(Uloga.STUDENT);
        account.setEmail("student@raf.rs");
        account.setPasswordHash("hash");
        when(repository.findByEmail(account.getEmail())).thenReturn(Optional.of(account));
        when(repository.findById(1L)).thenReturn(Optional.of(account));
        when(passwords.matches("password", "hash")).thenReturn(true);
        var service = new AuthService(repository, passwords, config.jwtEncoder(key), properties);
        var decoder = config.jwtDecoder(key);
        var original = decoder.decode(service.login(account.getEmail(), "password").token());
        var renewed = decoder.decode(service.obnovi(original).token());
        assertEquals(original.getSubject(), renewed.getSubject());
        assertEquals(original.getClaims().get("krajSesije"), renewed.getClaims().get("krajSesije"));
        assertEquals(original.getClaims().get(AuthService.CLAIM_STUDENT_ID), renewed.getClaims().get(AuthService.CLAIM_STUDENT_ID));

        var expired = Jwt.withTokenValue("test").headers(h -> h.putAll(original.getHeaders()))
                .claims(c -> c.putAll(original.getClaims())).issuedAt(Instant.now().minusSeconds(120))
                .expiresAt(Instant.now().minusSeconds(10)).build();
        assertThrows(UnauthorizedException.class, () -> service.obnovi(expired));
    }
}

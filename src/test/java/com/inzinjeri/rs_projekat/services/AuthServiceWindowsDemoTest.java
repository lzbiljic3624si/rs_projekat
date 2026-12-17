package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.exceptions.UnauthorizedException;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

class AuthServiceWindowsDemoTest {
    @Test
    void acceptsOnlyRafWindowsUserForDemoEmail() {
        assertEquals("lzbiljic3624si@raf.rs", AuthService.rafEmail("RAF\\lzbiljic3624si"));
        assertThrows(UnauthorizedException.class, () -> AuthService.rafEmail("HOME\\lzbiljic3624si"));
        assertThrows(UnauthorizedException.class, () -> AuthService.rafEmail("RAF\\other@example.com"));
        assertThrows(UnauthorizedException.class, () -> AuthService.rafEmail("RAF\\"));
    }
}

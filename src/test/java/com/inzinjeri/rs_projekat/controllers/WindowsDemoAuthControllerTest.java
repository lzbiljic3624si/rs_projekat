package com.inzinjeri.rs_projekat.controllers;

import com.inzinjeri.rs_projekat.exceptions.ForbiddenException;
import com.inzinjeri.rs_projekat.services.AuthService;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class WindowsDemoAuthControllerTest {
    @Test
    void rejectsNonLocalRequestsBeforeLogin() {
        var service = mock(AuthService.class);
        var request = mock(HttpServletRequest.class);
        when(request.getRemoteAddr()).thenReturn("192.0.2.1");
        assertThrows(ForbiddenException.class, () -> new WindowsDemoAuthController(service).login(request));
    }
}

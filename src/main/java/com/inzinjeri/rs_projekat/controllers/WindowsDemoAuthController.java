package com.inzinjeri.rs_projekat.controllers;

import com.inzinjeri.rs_projekat.controllers.response.LoginResponse;
import com.inzinjeri.rs_projekat.services.AuthService;
import com.inzinjeri.rs_projekat.utils.EntityMappers;
import lombok.RequiredArgsConstructor;
import jakarta.servlet.http.HttpServletRequest;
import com.inzinjeri.rs_projekat.exceptions.ForbiddenException;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/auth")
@Profile("windows-demo")
@RequiredArgsConstructor
public class WindowsDemoAuthController {
    private final AuthService authService;

    @PostMapping("/windows-demo")
    public LoginResponse login(HttpServletRequest request) {
        // shortcut: lokalni demo veruje Windows nalogu servera; za zajednicki server zameniti pravim SSO.
        if (!"127.0.0.1".equals(request.getRemoteAddr()) && !"::1".equals(request.getRemoteAddr())) {
            throw new ForbiddenException("Windows demo prijava je dostupna samo lokalno");
        }
        return EntityMappers.toLoginResponse(authService.lokalnaWindowsDemoPrijava());
    }
}

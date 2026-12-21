package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.exceptions.ConflictException;
import com.inzinjeri.rs_projekat.exceptions.ForbiddenException;
import com.inzinjeri.rs_projekat.exceptions.ResourceNotFoundException;
import com.inzinjeri.rs_projekat.model.Rad;
import com.inzinjeri.rs_projekat.model.RadnaKopija;
import com.inzinjeri.rs_projekat.model.StatusRada;
import com.inzinjeri.rs_projekat.repositories.RadRepository;
import com.inzinjeri.rs_projekat.repositories.RadnaKopijaRepository;
import com.inzinjeri.rs_projekat.utils.GitHubFiles;
import com.inzinjeri.rs_projekat.utils.VremeTermina;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.io.ByteArrayOutputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Arrays;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Optional;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/** cuvanje i oporavak nezavrsenog rada izmedju racunara. */
@Service
@RequiredArgsConstructor
public class RadnaKopijaService {
    public static final String REVIZIJA_HEADER = "X-Radna-Revizija";
    private static final String POCETNA_REVIZIJA = "0";

    private final RadRepository radovi;
    private final RadnaKopijaRepository kopije;
    private final GitHubService github;
    private final Clock clock;

    public record Projekat(String revizija, byte[] arhiva) {}

    /** Vraca poslednju radnu kopiju za nastavak na drugom racunaru. */
    @Transactional(readOnly = true)
    public Projekat preuzmi(Long id, Authentication auth) {
        Rad rad = radovi.findById(id).orElseThrow(() -> new ResourceNotFoundException("Rad ne postoji"));
        proveriStudenta(rad, auth);
        PravoPolaganja.proveriPristupFajlovimaDrugogRada(radovi, rad, LocalDateTime.now(clock));
        var kopija = kopije.findById(id);
        if (kopija.isPresent()) {
            return new Projekat(kopija.get().getRevizija(), kopija.get().getArhiva());
        }
        var zadatak = rad.getZadatak();
        if (zadatak == null || rad.getIzvorniCommit() == null || zadatak.getGithubFolder() == null) {
            throw new ConflictException("Rad nema potvrđenu verziju zadatka");
        }
        return new Projekat(POCETNA_REVIZIJA, rad.getGithubCommit() != null
                ? github.archive(rad.getGithubRepo(), rad.getGithubCommit(), rad.getGithubFolder())
                : github.starterArchive(zadatak.getGithubRepo(), rad.getIzvorniCommit(), zadatak.getGithubFolder()));
    }

    /** Cuva automatske izmene uz proveru revizije. */
    @Transactional
    public String sacuvaj(Long id, String ocekivana, List<MultipartFile> files, List<String> paths,
                          Authentication auth) {
        Rad rad = radovi.findByIdZaIzmenu(id).orElseThrow(() -> new ResourceNotFoundException("Rad ne postoji"));
        proveriStudenta(rad, auth);
        VremeTermina.proveriUToku(rad.getZadatak().getGrupa().getTermin(), LocalDateTime.now(clock));
        return sacuvajVerziju(rad, ocekivana, GitHubFiles.upload(files, paths));
    }

    String sacuvajVerziju(Rad rad, String ocekivana, List<GitHubService.UploadFile> files) {
        RadnaKopija kopija = kopije.findById(rad.getId()).orElse(null);
        byte[] arhiva = zip(files);
        if (kopija != null && Arrays.equals(arhiva, kopija.getArhiva())) return kopija.getRevizija();
        proveriReviziju(kopija, ocekivana);
        String revizija = UUID.randomUUID().toString();
        if (kopija == null) kopije.save(new RadnaKopija(rad, revizija, arhiva));
        else kopija.azuriraj(revizija, arhiva);
        return revizija;
    }

    Optional<Projekat> sacuvaniProjekat(Long id) {
        return kopije.findById(id).map(kopija -> new Projekat(kopija.getRevizija(), kopija.getArhiva()));
    }

    void obrisi(Long id) {
        kopije.deleteById(id);
    }

    Optional<List<GitHubService.UploadFile>> sacuvaniFajlovi(Long id) {
        return sacuvaniProjekat(id).map(kopija -> fajlovi(kopija.arhiva()));
    }

    static List<GitHubService.UploadFile> fajlovi(byte[] arhiva) {
        List<GitHubService.UploadFile> files = new ArrayList<>();
        // Arhive u bazi nastaju isključivo kroz validirani upload.
        try (var zip = new ZipInputStream(new ByteArrayInputStream(arhiva))) {
            for (ZipEntry entry; (entry = zip.getNextEntry()) != null;) {
                files.add(new GitHubService.UploadFile(entry.getName(), zip.readAllBytes()));
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return files;
    }

    private static void proveriStudenta(Rad rad, Authentication auth) {
        if (rad.getStudent() == null || !auth.getName().equals(rad.getStudent().getEmail())) {
            throw new ForbiddenException("Ovaj rad nije tvoj");
        }
        if (rad.getStatus() != StatusRada.PREUZET) {
            throw new ConflictException("Rad je već predat");
        }
    }

    private static void proveriReviziju(RadnaKopija kopija, String ocekivana) {
        if (!(kopija == null ? POCETNA_REVIZIJA : kopija.getRevizija()).equals(ocekivana)) {
            throw new ConflictException("Na serveru postoji novija radna kopija. Lokalni fajlovi su sačuvani.");
        }
    }

    static byte[] zip(List<GitHubService.UploadFile> files) {
        var bytes = new ByteArrayOutputStream();
        try (var zip = new ZipOutputStream(bytes)) {
            for (var file : files.stream().sorted(Comparator.comparing(GitHubService.UploadFile::path)).toList()) {
                ZipEntry entry = new ZipEntry(file.path());
                entry.setTime(0);
                zip.putNextEntry(entry);
                zip.write(file.content());
                zip.closeEntry();
            }
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        return bytes.toByteArray();
    }
}

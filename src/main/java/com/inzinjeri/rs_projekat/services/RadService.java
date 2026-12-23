package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.exceptions.BadRequestException;
import com.inzinjeri.rs_projekat.exceptions.ConflictException;
import com.inzinjeri.rs_projekat.exceptions.ForbiddenException;
import com.inzinjeri.rs_projekat.exceptions.ResourceNotFoundException;
import com.inzinjeri.rs_projekat.controllers.request.OcenaRadaRequest;
import com.inzinjeri.rs_projekat.controllers.response.RadResponse;
import com.inzinjeri.rs_projekat.model.Rad;
import com.inzinjeri.rs_projekat.model.StatusRada;
import com.inzinjeri.rs_projekat.model.Student;
import com.inzinjeri.rs_projekat.model.Zadatak;
import com.inzinjeri.rs_projekat.utils.VremeTermina;
import com.inzinjeri.rs_projekat.utils.GitHubFiles;
import com.inzinjeri.rs_projekat.utils.EntityMappers;
import com.inzinjeri.rs_projekat.repositories.*;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.time.LocalDateTime;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.ArrayList;
import java.util.Locale;

/** Zivotni ciklus rada: preuzimanje, cuvanje, predaja i ocenjivanje. */
@Service
@RequiredArgsConstructor
public class RadService {

    private final RadRepository radRepository;
    private final StudentRepository studentRepository;
    private final ZadatakRepository zadatakRepository;
    private final PrijavljenStudentRepository prijavljenStudentRepository;
    private final PredajePredmetRepository predajePredmetRepository;
    private final Clock clock;
    private final GitHubService github;
    private final RadnaKopijaService radneKopije;

    public record PocetakRada(RadResponse rad, String izvorniCommit, String nazivFoldera,
                              Instant krajTermina, Instant krajPredaje, Instant vremeServera) {}

    public record DodatniFilteri(Long rokId, Long ucionicaId, Long studentId,
                               String smer, String brojIndeksa, String godinaUpisa) {
        public DodatniFilteri(Long rokId, Long ucionicaId, Long studentId) {
            this(rokId, ucionicaId, studentId, null, null, null);
        }

        boolean odgovara(Rad rad) {
            if (rokId != null || ucionicaId != null) {
                var termin = rad.getZadatak().getGrupa().getTermin();
                if (rokId != null && (termin.getRok() == null || !rokId.equals(termin.getRok().getId()))) return false;
                if (ucionicaId != null && (termin.getUcionica() == null || !ucionicaId.equals(termin.getUcionica().getId()))) return false;
            }
            Student student = rad.getStudent();
            if (studentId != null && (student == null || !studentId.equals(student.getId()))) return false;
            String indeks = student == null ? null : student.getBrIndeksa();
            Integer godina = student == null ? null : student.getGodUpisa();
            return pocinjeSa(student == null ? null : student.getSmer(), smer)
                    && pocinjeSa(indeks == null ? null : indeks.split("/", 2)[0], brojIndeksa)
                    && pocinjeSa(godina == null ? null : godina.toString(), godinaUpisa);
        }

        private static boolean pocinjeSa(String vrednost, String filter) {
            return filter == null || filter.isBlank()
                    || vrednost != null && vrednost.toLowerCase(Locale.ROOT).startsWith(filter.strip().toLowerCase(Locale.ROOT));
        }
    }

    /** Filtrira radove po predmetu, roku, terminu, grupi, ucionici i studentu. */
    @Transactional(readOnly = true)
    public List<Rad> zaPredmet(Long predmetId, StatusRada status, Long grupaId, Long terminId,
                              Long zadatakId, DodatniFilteri filteri, Authentication auth) {
        proveriDaPredaje(auth, predmetId);
        return radRepository.findByPredmetIdAndFilters(predmetId, status, grupaId, terminId, zadatakId)
                .stream().filter(filteri::odgovara).toList();
    }

    @Transactional(readOnly = true)
    public Rad byId(Long radId, Authentication auth) {
        Rad rad = radRepository.findById(radId)
                .orElseThrow(() -> new ResourceNotFoundException("Rad ne postoji"));
        proveriPristupRadu(rad, auth);
        return rad;
    }

    /** Rad sme da vidi njegov student ili nastavnik predmeta. */
    private void proveriPristupRadu(Rad rad, Authentication auth) {
        boolean vlasnik = auth.getAuthorities().stream().anyMatch(a -> "ROLE_STUDENT".equals(a.getAuthority()))
                && rad.getStudent() != null && auth.getName().equals(rad.getStudent().getEmail());
        if (!vlasnik) {
            if (rad.getZadatak() == null || rad.getZadatak().getGrupa() == null
                    || rad.getZadatak().getGrupa().getTermin() == null
                    || rad.getZadatak().getGrupa().getTermin().getPredmet() == null) {
                throw new ConflictException("Rad nema predmet");
            }
            proveriDaPredaje(auth, rad.getZadatak().getGrupa().getTermin().getPredmet().getId());
        }
    }

    @Transactional
    public Rad izmeni(Long id, OcenaRadaRequest request, Authentication auth) {
        if (auth.getAuthorities().stream().noneMatch(a -> "ROLE_PROFESOR".equals(a.getAuthority()))) {
            throw new ForbiddenException("Samo profesor moze da ispravlja poene rada");
        }
        Rad rad = radZaIzmenu(id);
        proveriPristupRadu(rad, auth);
        if (request.getPoeni() == null || !Double.isFinite(request.getPoeni()) || request.getPoeni() < 0) {
            throw new BadRequestException("Poeni moraju biti nenegativan broj");
        }
        if (rad.getStatus() != StatusRada.OCENJEN) {
            throw new ConflictException("Ispravka poena je moguca samo za ocenjen rad");
        }
        rad.setPoeni(request.getPoeni());
        return radRepository.save(rad);
    }

    @Transactional
    public void obrisi(Long id, Authentication auth) {
        Rad rad = radZaIzmenu(id);
        proveriPristupRadu(rad, auth);
        radRepository.delete(rad);
        radRepository.flush();
    }

    private Rad radZaIzmenu(Long id) {
        return radRepository.findByIdZaIzmenu(id)
                .orElseThrow(() -> new ResourceNotFoundException("Rad ne postoji"));
    }

    /** Student dobija samo sopstvene radove i njihove poene. */
    @Transactional(readOnly = true)
    public List<Rad> moj(Authentication auth) {
        return radRepository.getRadByStudentEmail(auth.getName());
    }

    @Transactional(readOnly = true)
    public List<Rad> predati(Long predmetId, Authentication auth) {
        proveriDaPredaje(auth, predmetId);

        return radRepository.findByPredmetIdAndStatus(predmetId, StatusRada.PREDAT);
    }

    /** Pakuje izabrane radove za nastavnicko preuzimanje. */
    @Transactional(readOnly = true)
    public byte[] arhivaPredmeta(Long predmetId, StatusRada status, Long grupaId, Long terminId, Long zadatakId,  Authentication auth) {
        return arhivaPredmeta(predmetId, status, grupaId, terminId, zadatakId, new DodatniFilteri(null, null, null), auth);
    }

    @Transactional(readOnly = true)
    public byte[] arhivaPredmeta(Long predmetId, StatusRada status, Long grupaId, Long terminId, Long zadatakId,
                                DodatniFilteri filteri, Authentication auth) {
        proveriDaPredaje(auth, predmetId);

        // U arhivu mogu da udju samo predati i ocenjeni radovi.
        if (status != null
                && status != StatusRada.PREDAT
                && status != StatusRada.OCENJEN) {
            throw new BadRequestException(
                    "Moguce je preuzeti samo predate ili ocenjene radove");
        }

        // Pronalazimo radove uz primenu svih filtera.
        List<Rad> radovi = radRepository.findByPredmetIdAndFilters(predmetId, status, grupaId, terminId, zadatakId);

        // Pripremamo izvore za zajednicku ZIP arhivu.
        List<Rad> izabrani = radovi.stream()
                .filter(rad -> rad.getStatus() == StatusRada.PREDAT
                        || rad.getStatus() == StatusRada.OCENJEN)
                .filter(filteri::odgovara)
                .sorted(java.util.Comparator.comparing(Rad::getId))
                .toList();

        if(izabrani.isEmpty()) {
            throw new ResourceNotFoundException("Nema predatih ili ocenjenih radova za zadate filtere");
        }

        List<GitHubService.ArchiveSource> izvori = new ArrayList<>();
        long ukupnoBajtova = 0;
        int ukupnoFajlova = 0;
        for (Rad rad : izabrani) {
            var izvor = napraviArchiveSource(rad);
            if (izvor.files() != null) {
                ukupnoFajlova += izvor.files().size();
                ukupnoBajtova += izvor.files().stream().mapToLong(file -> file.content().length).sum();
                if (ukupnoFajlova > GitHubService.MAX_EXPORT_FILES || ukupnoBajtova > GitHubService.MAX_EXPORT_BYTES) {
                    throw GitHubService.exportLimit();
                }
            }
            izvori.add(izvor);
        }
        return github.archiveMany(izvori);
    }

    /** Nastavnik dodeljuje poene predatom radu. */
    @Transactional
    public Rad oceni (Long radId, OcenaRadaRequest request, Authentication auth){
        Rad rad = radZaIzmenu(radId);

        if(rad.getZadatak() == null
                || rad.getZadatak().getGrupa() == null
                || rad.getZadatak().getGrupa().getTermin() == null
                || rad.getZadatak().getGrupa().getTermin().getPredmet() == null){
            throw new ConflictException("Rad nema predmet");
        }

        Long predmetId = rad.getZadatak()
                .getGrupa()
                .getTermin()
                .getPredmet()
                .getId();

        proveriDaPredaje(auth, predmetId);

        if(rad.getStatus() != StatusRada.PREDAT){
            throw  new ConflictException("Rad nije spreman za ocenjivanje");
        }

        if(request.getPoeni() == null
                || !Double.isFinite(request.getPoeni())
                || request.getPoeni() < 0){
            throw new BadRequestException("Poeni moraju biti nenegativan broj");
        }

        rad.setPoeni(request.getPoeni());
        rad.setStatus(StatusRada.OCENJEN);

        return radRepository.save(rad);
    }

    @Transactional
    public Rad predaj(Long radId, Authentication auth){
        return predaj(radId, List.of(), List.of(), auth);
    }

    @Transactional
    public Rad predaj(Long radId, List<MultipartFile> files, List<String> paths, Authentication auth){
        return predaj(radId, files, paths, null, auth);
    }

    @Transactional
    public Rad predaj(Long radId, List<MultipartFile> files, List<String> paths, String revizija, Authentication auth){
        return predaj(radId, files, paths, revizija, false, auth);
    }

    /** Zavrsna predaja proverava termin i belezi vreme predaje. */
    @Transactional
    public Rad predaj(Long radId, List<MultipartFile> files, List<String> paths, String revizija, boolean poIsteku,
                      Authentication auth) {
        Rad rad = radZaIzmenu(radId);
        if(rad.getStudent() == null
                || !auth.getName().equals(rad.getStudent().getEmail())){
            throw new ForbiddenException("Ovaj rad nije tvoj");
        }
        if(rad.getStatus() != StatusRada.PREUZET){
            throw new ConflictException("Rad ne moze ponovo da se preda");
        }

        LocalDateTime sada = LocalDateTime.now(clock);
        var termin = rad.getZadatak() == null || rad.getZadatak().getGrupa() == null
                ? null : rad.getZadatak().getGrupa().getTermin();
        VremeTermina.proveriPredaju(termin, sada);
        if (poIsteku && sada.isBefore(termin.getDatum().atTime(termin.getVremeKraj()))) {
            throw new ConflictException("Automatska predaja je dostupna tek po isteku ispita");
        }

        var upload = GitHubFiles.upload(files, paths);
        if (rad.getGithubRepo() == null || rad.getGithubFolder() == null || rad.getIzvorniCommit() == null) {
            throw new ConflictException("Rad nema GitHub izvor; profesor prvo treba da objavi fajlove zadatka");
        }
        if (revizija != null) {
            return potvrdiPredaju(rad, radneKopije.sacuvajVerziju(rad, revizija, upload), sada);
        }
        premestiZasebanRad(rad);
        String commit = github.publishSnapshot(rad.getGithubRepo(), rad.getGithubFolder(), upload, rad.getGithubCommit());
        return zakljuciPredaju(rad, commit, sada);
    }

    /** Posle isteka potvrdjuje poslednju sacuvanu verziju nepredatog rada. */
    @Transactional
    public void predajIstekli(Long radId) {
        Rad rad = radRepository.findByIdZaIzmenu(radId).orElse(null);
        if (rad == null || rad.getStatus() != StatusRada.PREUZET) return;
        var termin = rad.getZadatak().getGrupa().getTermin();
        LocalDateTime kraj = termin.getDatum().atTime(termin.getVremeKraj());
        if (!LocalDateTime.now(clock).isAfter(kraj.plusMinutes(5))) return;
        var kopija = radneKopije.sacuvaniProjekat(radId);
        if (kopija.isPresent()) {
            potvrdiPredaju(rad, kopija.get().revizija(), kraj);
            return;
        }
        premestiZasebanRad(rad);
        String commit = rad.getGithubCommit();
        if (commit == null) {
            var zadatak = rad.getZadatak();
            var upload = radneKopije.sacuvaniFajlovi(radId).orElseGet(() ->
                    github.fajlovi(zadatak.getGithubRepo(), rad.getIzvorniCommit(), zadatak.getGithubFolder()));
            commit = github.publishSnapshot(rad.getGithubRepo(), rad.getGithubFolder(), upload, null);
        }
        zakljuciPredaju(rad, commit, kraj);
    }

    private Rad potvrdiPredaju(Rad rad, String revizija, LocalDateTime vreme) {
        rad.setRevizijaPredaje(revizija);
        rad.setRepoPutanjaResenja(null);
        rad.setVremePredaje(vreme);
        rad.setStatus(StatusRada.PREDAT);
        return radRepository.save(rad);
    }

    @Transactional
    public void objaviPotvrdjenuPredaju(Long id) {
        Rad rad = radRepository.findByIdZaIzmenu(id).orElse(null);
        if (rad == null || rad.getRevizijaPredaje() == null || rad.getRepoPutanjaResenja() != null) return;
        var files = fajloviPotvrdjenePredaje(rad);
        premestiZasebanRad(rad);
        String commit = github.publishSnapshot(rad.getGithubRepo(), rad.getGithubFolder(), files, rad.getGithubCommit());
        rad.setGithubCommit(commit);
        rad.setRepoPutanjaResenja(GitHubFiles.folderUrl(rad.getGithubRepo(), commit, rad.getGithubFolder()));
    }

    private Rad zakljuciPredaju(Rad rad, String commit, LocalDateTime sada) {
        rad.setGithubCommit(commit);
        rad.setRepoPutanjaResenja(GitHubFiles.folderUrl(rad.getGithubRepo(), commit, rad.getGithubFolder()));
        rad.setVremePredaje(sada);
        rad.setStatus(StatusRada.PREDAT);
        radneKopije.obrisi(rad.getId());

        return radRepository.save(rad);
    }

    @Transactional
    public Long preuzmi(Long zadatakId, Authentication auth){
        return preuzmiInterno(zadatakId, auth, false).getId();
    }

    /** Student zapocinje rad; belezi se vreme preuzimanja zadatka. */
    @Transactional
    public PocetakRada zapocni(Long zadatakId, Authentication auth) {
        Rad rad = preuzmiInterno(zadatakId, auth, true);
        String folder = rad.getGithubFolder();
        var termin = rad.getZadatak().getGrupa().getTermin();
        var kraj = termin.getDatum().atTime(termin.getVremeKraj()).atZone(clock.getZone());
        return new PocetakRada(EntityMappers.toResponse(rad), rad.getIzvorniCommit(),
                folder.substring(folder.lastIndexOf('/') + 1), kraj.toInstant(),
                kraj.plusMinutes(5).toInstant(), clock.instant());
    }

    /** Proverava pravo polaganja i termin, pa otvara rad ili nastavlja postojeci. */
    private Rad preuzmiInterno(Long zadatakId, Authentication auth, boolean oporavak){
        Student student = studentRepository.pronadjiPoEmailu(auth.getName())
                .orElseThrow(() -> new ForbiddenException("Prijavljeni korisnik nije student"));

        Zadatak zadatak = zadatakRepository.findByIdZaIzmenu(zadatakId)
                .orElseThrow(() -> new ResourceNotFoundException("Zadatak ne postoji"));

        if (zadatak.getGrupa() == null) {
            throw new ConflictException("Zadatku nije dodeljena grupa");
        }

        boolean smeDaPreuzme = PravoPolaganja.ima(prijavljenStudentRepository, student.getId(), zadatak.getGrupa());

        if (!smeDaPreuzme) {
            throw new ForbiddenException("Student nema pravo polaganja");
        }

        Rad postojeci = radRepository.findByStudentIZadatakZaIzmenu(student.getId(), zadatakId).orElse(null);
        if (oporavak && postojeci != null) {
            if (postojeci.getStatus() != StatusRada.PREUZET) {
                throw new ConflictException("Rad je vec predat i ne moze ponovo da se zapocne");
            }
            VremeTermina.proveriPredaju(zadatak.getGrupa().getTermin(), LocalDateTime.now(clock));
            if (postojeci.getIzvorniCommit() == null || postojeci.getGithubFolder() == null) {
                throw new ConflictException("Postojeci rad nema potvrdjen GitHub izvor");
            }
            premestiZasebanRad(postojeci);
            return postojeci;
        }
        if(postojeci != null || radRepository.existsByStudent_IdAndZadatak_Id(student.getId(),zadatakId)){
            throw new ConflictException("Zadatak je vec preuzet");
        }

        if (zadatak.getGithubRepo() == null || zadatak.getGithubFolder() == null || zadatak.getGithubCommit() == null) {
            throw new ConflictException("Profesor prvo treba da objavi GitHub fajlove zadatka");
        }

        LocalDateTime sada = LocalDateTime.now(clock);
        VremeTermina.proveriPreuzimanje(zadatak.getGrupa().getTermin(), sada);

        Rad rad = new Rad();
        rad.setStudent(student);
        rad.setZadatak(zadatak);
        pripremiGitHubRad(rad, student, zadatak);
        rad.setVremePreuzimanja(sada);
        rad.setStatus(StatusRada.PREUZET);

        return radRepository.save(rad);
    }

    private void premestiZasebanRad(Rad rad) {
        Zadatak zadatak = rad.getZadatak();
        if (zadatak == null || rad.getStudent() == null || rad.getGithubRepo() == null || zadatak.getGithubRepo() == null) return;
        String oznaka = "rad-" + zadatak.getId() + "-" + rad.getStudent().getId();
        if (!rad.getGithubRepo().endsWith("/rcode-" + oznaka) || !oznaka.equals(rad.getGithubFolder())) return;

        String stariRepo = rad.getGithubRepo();
        var fajlovi = github.fajlovi(stariRepo, github.head(stariRepo), rad.getGithubFolder());
        String izvorniCommit = rad.getIzvorniCommit();
        pripremiGitHubRad(rad, rad.getStudent(), zadatak);
        rad.setIzvorniCommit(izvorniCommit);
        rad.setGithubCommit(github.publishSnapshot(rad.getGithubRepo(), rad.getGithubFolder(), fajlovi, null));
    }

    private void pripremiGitHubRad(Rad rad, Student student, Zadatak zadatak) {
        if (zadatak.getGithubRepo() == null || zadatak.getGithubFolder() == null
                || !zadatak.getGithubFolder().endsWith("/zadatak")) {
            throw new ConflictException("Zadatak nema ispravnu GitHub putanju");
        }
        String prefix = zadatak.getGithubFolder().substring(0, zadatak.getGithubFolder().lastIndexOf('/') + 1);
        String email = student.getEmail();
        String ime = GitHubFiles.segment(email.substring(0, email.indexOf('@')), "student-" + student.getId());
        String base = prefix + ime;
        String folder = base;
        int suffix = 1;
        while (folder.equalsIgnoreCase(prefix + "zadatak")
                || !radRepository.pronadjiFolderZaIzmenu(zadatak.getGithubRepo(), folder).isEmpty()) {
            folder = base + "-" + student.getId() + (suffix == 1 ? "" : "-" + suffix);
            suffix++;
        }
        rad.setGithubRepo(zadatak.getGithubRepo());
        rad.setGithubFolder(folder);
        rad.setIzvorniCommit(zadatak.getGithubCommit());
    }

    @Transactional(readOnly = true)
    public List<GitHubService.TreeEntry> stablo(Long id, boolean radna, Authentication auth) {
        Rad rad = radZaCitanjeFajlova(id, auth);
        if (!radna && rad.getRevizijaPredaje() != null) {
            return fajloviPotvrdjenePredaje(rad).stream().map(file ->
                    new GitHubService.TreeEntry(file.path(), "blob", null, file.content().length)).toList();
        }
        String commit = commitZaCitanje(rad, radna);
        return github.tree(rad.getGithubRepo(), commit, rad.getGithubFolder());
    }

    @Transactional(readOnly = true)
    public GitHubService.FileContent fajl(Long id, String path, boolean radna, Authentication auth) {
        Rad rad = radZaCitanjeFajlova(id, auth);
        if (!radna && rad.getRevizijaPredaje() != null) {
            String validated = GitHubFiles.path(path);
            var file = fajloviPotvrdjenePredaje(rad).stream().filter(item -> item.path().equals(validated))
                    .findFirst().orElseThrow(() -> new ResourceNotFoundException("Fajl ne postoji"));
            return new GitHubService.FileContent(file.path(), null, null, file.content(), !GitHubFiles.isText(file.content()));
        }
        String commit = commitZaCitanje(rad, radna);
        return github.read(rad.getGithubRepo(), commit, rad.getGithubFolder(), GitHubFiles.path(path));
    }

    @Transactional(readOnly = true)
    public byte[] arhiva(Long id, boolean radna, Authentication auth) {
        Rad rad = radZaCitanjeFajlova(id, auth);
        if (!radna && rad.getRevizijaPredaje() != null) return potvrdjeniProjekat(rad).arhiva();
        String commit = commitZaCitanje(rad, radna);
        return github.archive(rad.getGithubRepo(), commit, rad.getGithubFolder());
    }

    private Rad radZaCitanjeFajlova(Long id, Authentication auth) {
        Rad rad = byId(id, auth);
        if (auth.getAuthorities().stream().anyMatch(a -> "ROLE_STUDENT".equals(a.getAuthority()))) {
            PravoPolaganja.proveriPristupFajlovimaDrugogRada(radRepository, rad, LocalDateTime.now(clock));
        }
        return rad;
    }

    private RadnaKopijaService.Projekat potvrdjeniProjekat(Rad rad) {
        return radneKopije.sacuvaniProjekat(rad.getId()).filter(kopija -> kopija.revizija().equals(rad.getRevizijaPredaje()))
                .orElseThrow(() -> new ConflictException("Potvrđena revizija rada nije dostupna"));
    }

    private List<GitHubService.UploadFile> fajloviPotvrdjenePredaje(Rad rad) {
        return RadnaKopijaService.fajlovi(potvrdjeniProjekat(rad).arhiva());
    }

    private String commitZaCitanje(Rad rad, boolean radna) {
        proveriGitHubPredaju(rad);
        return radna ? github.head(rad.getGithubRepo()) : rad.getGithubCommit();
    }

    private void proveriGitHubPredaju(Rad rad) {
        if (rad.getStatus() == StatusRada.PREUZET || rad.getGithubRepo() == null
                || rad.getGithubFolder() == null || rad.getGithubCommit() == null) {
            throw new ConflictException("Rad nema potvrdjenu GitHub predaju");
        }
    }



    private void proveriDaPredaje(Authentication auth, Long predmetId) {
        boolean predaje = predajePredmetRepository.getPredmetiZaPredavaca(auth.getName())
                .stream()
                .anyMatch(veza -> veza.getPredmet() != null
                        && predmetId.equals(veza.getPredmet().getId()));

        if (!predaje) {
            throw new ForbiddenException("Profesor ne predaje ovaj predmet");
        }
    }

    private GitHubService.ArchiveSource napraviArchiveSource(Rad rad){
        if (rad.getRevizijaPredaje() != null) {
            return new GitHubService.ArchiveSource(rad.getId(), null, null, rad.getGithubFolder(), fajloviPotvrdjenePredaje(rad));
        }
        if(rad.getGithubRepo() == null
                || rad.getGithubFolder() == null
                || rad.getGithubCommit() == null){
            throw new ConflictException(
                    "Rad" + rad.getId() + " nema sacuvanu GitHub putanju ili commit"
            );
        }

        return new GitHubService.ArchiveSource(
                rad.getId(),
                rad.getGithubRepo(),
                rad.getGithubCommit(),
                rad.getGithubFolder()
        );
    }
}

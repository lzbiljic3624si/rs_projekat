package com.inzinjeri.rs_projekat.services;

import com.inzinjeri.rs_projekat.exceptions.GitHubException;
import com.inzinjeri.rs_projekat.utils.GitHubFiles;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** Citanje i cuvanje projekata i resenja u GitHub repozitorijumu. */
@Service
public class GitHubService {
    private static final int MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
    private static final int MAX_REF_ATTEMPTS = 3;
    static final long MAX_EXPORT_BYTES = 100L * 1024 * 1024;
    static final int MAX_EXPORT_FILES = 20_000;
    private static final int MAX_CACHED_STARTERS = 16;
    private final Map<Starter, CompletableFuture<byte[]>> starters = new LinkedHashMap<>(16, 0.75f, true);
    private final RestClient client;
    private final JsonMapper mapper = JsonMapper.builder().build();
    private final String owner;
    private final String token;

    public record UploadFile(String path, byte[] content) {}
    private record Starter(String repo, String commit, String folder) {}
    public record TreeEntry(String path, String type, String sha, long size) {}
    public record FileContent(String path, String sha, String commit, byte[] content, boolean binary) {}
    public record ArchiveSource(Long radId, String repo, String commit, String folder, List<UploadFile> files) {
        public ArchiveSource(Long radId, String repo, String commit, String folder) {
            this(radId, repo, commit, folder, null);
        }
    }

    @Autowired
    public GitHubService(@Value("${app.github.owner:}") String owner,
                         @Value("${app.github.token:}") String token) {
        this(owner, token, productionClient());
    }

    // Dozvoljava testovima da ubace kontrolisani HTTP klijent.
    GitHubService(String owner, String token, RestClient client) {
        this.owner = owner == null ? "" : owner.trim();
        this.token = token == null ? "" : token.trim();
        this.client = client.mutate()
                .defaultHeader("Authorization", "Bearer " + this.token)
                .defaultHeader("Accept", "application/vnd.github+json")
                .defaultHeader("X-GitHub-Api-Version", "2026-03-10")
                .defaultHeader("User-Agent", "rs-projekat")
                .build();
    }

    // Postavlja GitHub adresu i vremenska ogranicenja za stvarne HTTP pozive.
    private static RestClient productionClient() {
        HttpClient httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
                .followRedirects(HttpClient.Redirect.NEVER).build();
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(httpClient);
        factory.setReadTimeout(Duration.ofSeconds(15));
        return RestClient.builder().baseUrl("https://api.github.com").requestFactory(factory).build();
    }

    // Proverava da li su repo i njegova podrazumevana grana dostupni.
    public void verifyRepository(String repo) {
        String branch = repositoryBranch(repo);
        head(repo, branch);
    }

    public String createPrivateRepository(String name) {
        if (owner.isBlank() || token.isBlank()) {
            throw new GitHubException(503, "GitHub nije podesen: potrebni su GITHUB_OWNER i GITHUB_TOKEN");
        }
        if (name == null || !name.matches("[A-Za-z0-9][A-Za-z0-9._-]{0,79}")) {
            throw new GitHubException(400, "Neispravan naziv repozitorijuma");
        }
        String type = requestPath(HttpMethod.GET, "/users/" + owner, null, false).path("type").asString("");
        String endpoint;
        if ("Organization".equals(type)) {
            endpoint = "/orgs/" + owner + "/repos";
        } else if ("User".equals(type)) {
            String login = requestPath(HttpMethod.GET, "/user", null, false).path("login").asString("");
            if (!owner.equalsIgnoreCase(login)) {
                throw new GitHubException(403, "GitHub token ne pripada podesenom vlasniku");
            }
            endpoint = "/user/repos";
        } else {
            throw malformed();
        }
        JsonNode created = requestPath(HttpMethod.POST, endpoint,
                Map.of("name", name, "private", true, "auto_init", true), false);
        String repo = owner + "/" + name;
        if (!created.path("private").asBoolean()
                || !repo.equalsIgnoreCase(created.path("full_name").asString(""))
                || created.path("default_branch").asString("").isBlank()) {
            throw new GitHubException(502, "GitHub nije potvrdio privatni inicijalizovani repozitorijum");
        }
        return "https://github.com/" + repo;
    }

    public List<UploadFile> fajlovi(String repo, String commit, String folder) {
        repositoryBranch(repo);
        return treeAt(repo, commit, folder).stream().filter(entry -> "blob".equals(entry.type()))
                .map(entry -> new UploadFile(entry.path(), readBlob(repo, commit, entry).content())).toList();
    }

    // Vraca SHA trenutno poslednjeg commita na podrazumevanoj grani.
    public String head(String repo) {
        return head(repo, repositoryBranch(repo));
    }

    // Lista sadrzaj foldera iz tacno zadatog commita.
    public List<TreeEntry> tree(String repo, String commit, String folder) {
        repositoryBranch(repo);
        return treeAt(repo, commit, folder);
    }

    // Cita fajl iz zadate verzije i vraca njegov sadrzaj i SHA.
    public FileContent read(String repo, String commit, String folder, String path) {
        repositoryBranch(repo);
        path = GitHubFiles.path(path);
        List<TreeEntry> entries = treeAt(repo, commit, folder);
        return readBlob(repo, commit, file(entries, path));
    }

    // Pakuje fajlove jednog rada iz sacuvane verzije u ZIP.
    public byte[] archive(String repo, String commit, String folder) {
        repositoryBranch(repo);
        List<TreeEntry> entries = treeAt(repo, commit, folder);
        try (ByteArrayOutputStream output = new ByteArrayOutputStream();
             ZipOutputStream zip = new ZipOutputStream(output)) {
            long total = 0;
            for (TreeEntry entry : entries) {
                if (!"blob".equals(entry.type())) continue;
                byte[] bytes = readBlob(repo, commit, entry).content();
                total += bytes.length;
                if (total > GitHubFiles.MAX_TOTAL_BYTES) throw limit();
                ZipEntry zipped = new ZipEntry(entry.path());
                zipped.setTime(0); // Ista arhiva ima isti vremenski podatak pri svakom preuzimanju.
                zip.putNextEntry(zipped);
                zip.write(bytes);
                zip.closeEntry();
            }
            zip.finish();
            return output.toByteArray();
        } catch (IOException e) {
            throw new GitHubException(502, "Nije moguce pripremiti arhivu projekta");
        }
    }

    void rememberStarter(String repo, String commit, String folder, List<UploadFile> files) {
        byte[] archive = RadnaKopijaService.zip(files);
        synchronized (starters) {
            starters.put(new Starter(repo, commit, folder), CompletableFuture.completedFuture(archive));
            trimStarters();
        }
    }

    byte[] starterArchive(String repo, String commit, String folder) {
        Starter key = new Starter(repo, commit, folder);
        var loading = new CompletableFuture<byte[]>();
        CompletableFuture<byte[]> existing;
        synchronized (starters) {
            existing = starters.putIfAbsent(key, loading);
        }
        if (existing == null) {
            try {
                loading.complete(archive(repo, commit, folder));
            } catch (RuntimeException error) {
                loading.completeExceptionally(error);
                synchronized (starters) { starters.remove(key, loading); }
            } finally {
                synchronized (starters) { trimStarters(); }
            }
            existing = loading;
        }
        try {
            return existing.join();
        } catch (CompletionException error) {
            if (error.getCause() instanceof RuntimeException cause) throw cause;
            throw error;
        }
    }

    private void trimStarters() {
        var entries = starters.values().iterator();
        while (starters.size() > MAX_CACHED_STARTERS && entries.hasNext()) {
            if (entries.next().isDone()) entries.remove();
        }
    }

    // Pakuje vise radova u jedan ZIP i cuva njihove putanje unutar arhive.
    public byte[] archiveMany(List<ArchiveSource> sources){

        if(sources == null || sources.isEmpty()){
            throw new GitHubException(404,
                    "Nema radova za preuzimanje");
        }

        Set<Long> radIds = new HashSet<>();
        Set<String> repositories = new HashSet<>();
        for (ArchiveSource source : sources) {

            if (source == null
                    || source.radId() == null
                    || source.radId() <= 0) {
                throw new GitHubException(400, "Neispravan ID rada");
            }

            if (!radIds.add(source.radId())) {
                throw new GitHubException(400,
                        "Rad je prosledjen vise puta");
            }

            if (source.files() != null) {
                GitHubFiles.path(source.folder());
                if (!source.files().isEmpty()) validateUpload(source.files());
                continue;
            }
            if (source.repo() == null || source.repo().isBlank()
                    || source.commit() == null || source.commit().isBlank()
                    || source.folder() == null || source.folder().isBlank()) {
                throw new GitHubException(409,
                        "Rad nema sacuvanu GitHub putanju ili verziju");
            }

            GitHubFiles.path(source.folder());
            sha(source.commit());

            // Svaki repo proveravamo samo jednom.
            String repoKey = source.repo().toLowerCase(Locale.ROOT);

            if (repositories.add(repoKey)) {
                repositoryBranch(source.repo());
            }
        }

        try (ByteArrayOutputStream output = new ByteArrayOutputStream(); ZipOutputStream zip = new ZipOutputStream(output)){
            long total = 0;
            int fileCount = 0;

            Set<String> zipPaths = new HashSet<>();
            for (ArchiveSource source : sources) {
                Map<String, UploadFile> local = source.files() == null ? Map.of() : source.files().stream()
                        .collect(Collectors.toMap(UploadFile::path, Function.identity()));
                List<TreeEntry> entries = source.files() == null
                        ? treeAt(source.repo(), source.commit(), source.folder())
                        : source.files().stream().map(file -> new TreeEntry(file.path(), "blob", null, file.content().length)).toList();

                int radFiles = 0;

                for(TreeEntry entry : entries){
                    // Preskacemo direktorijume.
                    if (!"blob".equals(entry.type())) {
                        continue;
                    }

                    fileCount++;
                    total += entry.size();

                    if (fileCount > MAX_EXPORT_FILES || total > MAX_EXPORT_BYTES) {
                        throw exportLimit();
                    }

                    // Cuvamo originalnu strukturu putanje.
                    String zipPath = source.folder() + "/" + entry.path();

                    if (!zipPaths.add(zipPath.toLowerCase(Locale.ROOT))) {
                        throw new GitHubException(409,
                                "Putanje fajlova u ZIP arhivi se ponavljaju");
                    }

                    // Preuzimamo stvarni sadrzaj fajla.
                    byte[] content = source.files() == null ? readBlob(source.repo(), source.commit(), entry).content()
                            : local.get(entry.path()).content();

                    ZipEntry zipped = new ZipEntry(zipPath);
                    zipped.setTime(0);

                    zip.putNextEntry(zipped);
                    zip.write(content);
                    zip.closeEntry();

                    radFiles++;
                }

                if (radFiles == 0) {
                    throw new GitHubException(
                            409,
                            "Rad " + source.radId()
                                    + " nema fajlove za preuzimanje"
                    );
                }
            }
            zip.finish();

            return output.toByteArray();
        } catch (IOException e){
            throw new GitHubException(502, "Nije moguce pripremiti zajednicku ZIP arhivu");
        }
    }

    static GitHubException exportLimit() {
        return new GitHubException(413, "Zajednički ZIP može imati do 20.000 fajlova i 100 MiB. Izaberite uži filter.");
    }

    // Objavljuje folder; expectedCommit stiti postojeci rad od pregazivanja tudjih izmena.
    public String publish(String repo, String folder, List<UploadFile> files, String expectedCommit) {
        return publish(repo, folder, files, expectedCommit, false);
    }

    public String publishSnapshot(String repo, String folder, List<UploadFile> files, String expectedCommit) {
        return publish(repo, folder, files, expectedCommit, true);
    }

    private String publish(String repo, String folder, List<UploadFile> files, String expectedCommit, boolean snapshot) {
        String branch = repositoryBranch(repo);
        folder = GitHubFiles.path(folder);
        validateUpload(files);
        if (expectedCommit != null) sha(expectedCommit);
        String replacement = null;
        String expectedFolder = null;
        if (expectedCommit != null) {
            expectedFolder = folderTree(repo, commitTree(repo, expectedCommit), folder);
            if (expectedFolder == null) throw new GitHubException(409, "Sacuvana verzija nema trazeni folder");
        }
        for (int attempt = 0; attempt < MAX_REF_ATTEMPTS; attempt++) {
            String parent = head(repo, branch);
            String root = commitTree(repo, parent);
            String current = folderTree(repo, root, folder);
            boolean konflikt = expectedCommit == null ? current != null : !expectedFolder.equals(current);
            if (konflikt && !snapshot) throw konfliktFoldera();
            if (replacement == null) {
                Map<String, TreeEntry> existing = snapshot && current != null ? entries(repo, current).stream()
                        .filter(entry -> "blob".equals(entry.type()))
                        .collect(Collectors.toMap(TreeEntry::path, Function.identity())) : Map.of();
                boolean unchanged = existing.size() == files.size() && files.stream()
                        .allMatch(file -> sameBlob(existing.get(file.path()), file.content()));
                if (unchanged) return parent;
                if (konflikt) throw konfliktFoldera();
                List<Map<String, Object>> entries = new ArrayList<>();
                for (UploadFile file : files) {
                    TreeEntry previous = existing.get(file.path());
                    String blob = sameBlob(previous, file.content()) ? previous.sha() : writeBlob(repo, file.content());
                    entries.add(blobEntry(file.path(), blob));
                }
                replacement = responseSha(request(repo, HttpMethod.POST, "git/trees", Map.of("tree", entries), false));
            }
            if (snapshot && replacement.equals(current)) return parent;
            if (konflikt) throw konfliktFoldera();
            try {
                return commitFolder(repo, branch, parent, root, folder, replacement);
            } catch (RefConflict ignored) {
                // Samo pomeranje grane ponavljamo; folder ponovo proveravamo pre upisa.
            }
        }
        throw new GitHubException(409, "Repozitorijum se istovremeno menja. Pokusaj ponovo");
    }

    private GitHubException konfliktFoldera() {
        return new GitHubException(409,
                "Folder vec postoji ili je izmenjen. Proveri GitHub i sacuvanu vezu pre ponovnog upisa");
    }

    private boolean sameBlob(TreeEntry entry, byte[] content) {
        if (entry == null || entry.size() != content.length) return false;
        try {
            var digest = MessageDigest.getInstance(entry.sha().length() == 64 ? "SHA-256" : "SHA-1");
            digest.update(("blob " + content.length + "\0").getBytes(StandardCharsets.UTF_8));
            return entry.sha().equalsIgnoreCase(HexFormat.of().formatHex(digest.digest(content)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    // Ogranicava pristup na podeseni GitHub nalog i privatne repozitorijume.
    private String repositoryBranch(String repo) {
        if (owner.isBlank() || token.isBlank()) {
            throw new GitHubException(503, "GitHub nije podesen: potrebni su GITHUB_OWNER i GITHUB_TOKEN");
        }
        if (repo == null || !repo.matches("[A-Za-z0-9-]+/[A-Za-z0-9._-]+")
                || !repo.substring(0, repo.indexOf('/')).equalsIgnoreCase(owner)) {
            throw new GitHubException(400, "Repozitorijum mora pripadati podesenom GitHub vlasniku");
        }
        JsonNode metadata = request(repo, HttpMethod.GET, "", null, false);
        if (!metadata.path("private").asBoolean()) {
            throw new GitHubException(409, "Repozitorijum roka mora biti privatan");
        }
        String branch = metadata.path("default_branch").asString("");
        if (branch.isBlank()) throw new GitHubException(409, "Inicijalizuj GitHub repo README fajlom");
        if (!branch.matches("[A-Za-z0-9._/-]{1,255}") || branch.contains("..")
                || branch.startsWith("/") || branch.contains("//") || branch.endsWith("/")) {
            throw malformed();
        }
        return branch;
    }

    // Cita vrh grane i daje jasnu gresku ako repo jos nema pocetni commit.
    private String head(String repo, String branch) {
        try {
            return sha(request(repo, HttpMethod.GET, "git/ref/heads/" + branch, null, false)
                    .path("object").path("sha").asString(""));
        } catch (GitHubException e) {
            if (e.getStatus() == 404 || e.getStatus() == 409) {
                throw new GitHubException(409, "Repo nema pocetni commit. Dodaj README na GitHub-u");
            }
            throw e;
        }
    }

    // Iz commita uzima SHA korenskog stabla fajlova.
    private String commitTree(String repo, String commit) {
        return sha(request(repo, HttpMethod.GET, "git/commits/" + sha(commit), null, false)
                .path("tree").path("sha").asString(""));
    }

    // Prati segmente putanje kroz Git stabla do trazenog foldera.
    private String folderTree(String repo, String root, String folder) {
        String current = root;
        for (String segment : GitHubFiles.path(folder).split("/")) {
            JsonNode tree = request(repo, HttpMethod.GET, "git/trees/" + current, null, false);
            checkTree(tree);
            JsonNode found = null;
            for (JsonNode entry : tree.get("tree")) {
                if (segment.equals(entry.path("path").asString())) {
                    found = entry;
                    break;
                }
            }
            if (found == null) return null;
            if (!"tree".equals(found.path("type").asString()) || !"040000".equals(found.path("mode").asString())) {
                throw new GitHubException(409, "Putanja foldera se poklapa sa fajlom ili nepodrzanom Git stavkom");
            }
            current = sha(found.path("sha").asString(""));
        }
        return current;
    }

    // Razresava folder u zadatom commitu, pa cita njegove stavke.
    private List<TreeEntry> treeAt(String repo, String commit, String folder) {
        String folderSha = folderTree(repo, commitTree(repo, commit), folder);
        if (folderSha == null) throw new GitHubException(404, "Folder ne postoji u trazenoj verziji");
        return entries(repo, folderSha);
    }

    // Cita celo podstablo i odbija nepodrzane stavke, duplikate i prevelike radove.
    private List<TreeEntry> entries(String repo, String folderSha) {
        JsonNode response = request(repo, HttpMethod.GET, "git/trees/" + folderSha + "?recursive=1", null, false);
        checkTree(response);
        List<TreeEntry> entries = new ArrayList<>();
        Set<String> paths = new HashSet<>();
        Set<String> filePaths = new HashSet<>();
        int files = 0;
        long total = 0;
        for (JsonNode entry : response.get("tree")) {
            String path = GitHubFiles.path(entry.path("path").asString(""));
            if (!paths.add(path.toLowerCase(Locale.ROOT))) {
                throw new GitHubException(409, "Folder sadrzi nazive koji se razlikuju samo po velicini slova");
            }
            String type = entry.path("type").asString("");
            String mode = entry.path("mode").asString("");
            boolean directory = "tree".equals(type) && "040000".equals(mode);
            if (!directory && !("blob".equals(type) && ("100644".equals(mode) || "100755".equals(mode)))) {
                throw new GitHubException(409, "Simbolicki linkovi i Git submoduli nisu podrzani");
            }
            long size = directory ? 0 : entry.path("size").asLong(-1);
            if (!directory) {
                filePaths.add(path.toLowerCase(Locale.ROOT));
                files++;
                total += size;
                if (size < 0 || size > GitHubFiles.MAX_FILE_BYTES || files > GitHubFiles.MAX_FILES
                        || total > GitHubFiles.MAX_TOTAL_BYTES) throw limit();
            }
            entries.add(new TreeEntry(path, type, sha(entry.path("sha").asString("")), size));
        }
        rejectFileParents(paths, filePaths, 409);
        return List.copyOf(entries);
    }

    // Dekodira Git blob i proverava da sadrzaj odgovara prijavljenoj velicini.
    private FileContent readBlob(String repo, String commit, TreeEntry entry) {
        JsonNode response = request(repo, HttpMethod.GET, "git/blobs/" + entry.sha(), null, false);
        if (!"base64".equals(response.path("encoding").asString())) throw malformed();
        byte[] content;
        try {
            content = Base64.getDecoder().decode(response.path("content").asString("").replace("\n", "").replace("\r", ""));
        } catch (IllegalArgumentException e) {
            throw malformed();
        }
        if (content.length > GitHubFiles.MAX_FILE_BYTES) throw limit();
        if (response.path("size").asLong(-1) != content.length || entry.size() != content.length) throw malformed();
        return new FileContent(entry.path(), entry.sha(), commit, content, !GitHubFiles.isText(content));
    }

    // Nalazi obican fajl po putanji ili prijavljuje da ga nema.
    private TreeEntry file(List<TreeEntry> entries, String path) {
        return entries.stream().filter(e -> "blob".equals(e.type()) && path.equals(e.path()))
                .findFirst().orElseThrow(() -> new GitHubException(404, "Fajl ne postoji u trazenoj verziji"));
    }

    // Salje sadrzaj kao Git blob; vraceni SHA se koristi pri pravljenju stabla.
    private String writeBlob(String repo, byte[] content) {
        return responseSha(request(repo, HttpMethod.POST, "git/blobs",
                Map.of("encoding", "base64", "content", Base64.getEncoder().encodeToString(content)), false));
    }

    // Pravi opis obicnog fajla koji Git API ocekuje u zahtevu za stablo.
    private Map<String, Object> blobEntry(String path, String blob) {
        return Map.of("path", path, "mode", "100644", "type", "blob", "sha", blob);
    }

    // Umece novo stablo foldera, pravi commit i bez prisilnog upisa pomera granu.
    private String commitFolder(String repo, String branch, String parent, String root, String folder, String replacement) {
        String newRoot = responseSha(request(repo, HttpMethod.POST, "git/trees",
                Map.of("base_tree", root, "tree", List.of(
                        Map.of("path", folder, "mode", "040000", "type", "tree", "sha", replacement))), false));
        String commit = responseSha(request(repo, HttpMethod.POST, "git/commits",
                Map.of("message", "Sacuvani fajlovi kroz ispitnu aplikaciju", "tree", newRoot, "parents", List.of(parent)), false));
        request(repo, HttpMethod.PATCH, "git/refs/heads/" + branch, Map.of("sha", commit, "force", false), true);
        return commit;
    }

    // Proverava broj, putanje i ukupnu velicinu fajlova pre slanja na GitHub.
    private void validateUpload(List<UploadFile> files) {
        if (files == null || files.isEmpty() || files.size() > GitHubFiles.MAX_FILES) {
            throw new GitHubException(400, "Objava mora imati izmedju 1 i 200 fajlova");
        }
        Set<String> paths = new HashSet<>();
        long total = 0;
        for (UploadFile file : files) {
            if (file == null || file.content() == null) throw new GitHubException(400, "Nedostaje sadrzaj fajla");
            String path = GitHubFiles.path(file.path());
            if (!paths.add(path.toLowerCase(Locale.ROOT))) throw new GitHubException(400, "Putanje fajlova se ponavljaju");
            total += file.content().length;
            if (file.content().length > GitHubFiles.MAX_FILE_BYTES || total > GitHubFiles.MAX_TOTAL_BYTES) throw limit();
        }
        rejectFileParents(paths, paths, 400);
    }

    // Odbija putanju koja bi morala biti i fajl i roditeljski folder.
    private void rejectFileParents(Set<String> paths, Set<String> filePaths, int status) {
        for (String path : paths) {
            int slash = path.indexOf('/');
            while (slash >= 0) {
                if (filePaths.contains(path.substring(0, slash))) {
                    throw new GitHubException(status, "Putanja je istovremeno fajl i folder");
                }
                slash = path.indexOf('/', slash + 1);
            }
        }
    }

    // Nepotpuno GitHub stablo ne sme da se koristi kao potpuna lista fajlova.
    private void checkTree(JsonNode response) {
        if (response.path("truncated").asBoolean() || !response.path("tree").isArray()) {
            throw new GitHubException(502, "GitHub nije vratio potpuno stablo fajlova");
        }
    }

    // Iz GitHub odgovora uzima i proverava SHA novog objekta.
    private String responseSha(JsonNode response) {
        return sha(response.path("sha").asString(""));
    }

    // Prihvata SHA-1 i SHA-256 zapise Git objekata.
    private String sha(String value) {
        if (value == null || !value.matches("(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})")) throw malformed();
        return value;
    }

    // Zajednicki HTTP poziv: ogranicava odgovor i prevodi GitHub greske u greske aplikacije.
    private JsonNode request(String repo, HttpMethod method, String suffix, Object body, boolean refUpdate) {
        return requestPath(method, "/repos/" + repo + (suffix.isEmpty() ? "" : "/" + suffix), body, refUpdate);
    }

    private JsonNode requestPath(HttpMethod method, String path, Object body, boolean refUpdate) {
        try {
            RestClient.RequestBodySpec request = client.method(method).uri(path);
            if (body != null) request.contentType(MediaType.APPLICATION_JSON).body(body);
            return request.exchange((httpRequest, response) -> {
                int status = response.getStatusCode().value();
                if (status < 200 || status >= 300) {
                    // Konflikt pomeranja grane vraca se pozivaocu da ponovo proveri stanje.
                    if (refUpdate && (status == 409 || status == 422)) throw new RefConflict();
                    if (status == 429 || "0".equals(response.getHeaders().getFirst("X-RateLimit-Remaining"))
                            || response.getHeaders().getFirst("Retry-After") != null) {
                        throw new GitHubException(429, "GitHub ogranicava broj poziva. Pokusaj ponovo kasnije");
                    }
                    if (status == 401 || status == 403) {
                        throw new GitHubException(503, "GitHub token nema potreban pristup. Proveri Contents dozvole i izabrani repo");
                    }
                    if (status == 404) throw new GitHubException(404, "GitHub repo ili trazena verzija nisu dostupni podesenom tokenu");
                    if (status == 409) throw new GitHubException(409, "GitHub repo nije inicijalizovan ili je upis u konfliktu");
                    if (status == 422) throw new GitHubException(409, "GitHub odbija upis. Proveri sadrzaj i pravila grane");
                    throw new GitHubException(502, "GitHub trenutno ne moze da obradi zahtev");
                }
                byte[] bytes = response.getBody().readNBytes(MAX_RESPONSE_BYTES + 1);
                if (bytes.length > MAX_RESPONSE_BYTES) throw new GitHubException(502, "GitHub odgovor prelazi dozvoljenu velicinu");
                try {
                    JsonNode value = mapper.readTree(bytes);
                    if (value == null || !value.isObject()) throw malformed();
                    return value;
                } catch (GitHubException e) {
                    throw e;
                } catch (RuntimeException e) {
                    throw malformed();
                }
            });
        } catch (RestClientException e) {
            throw new GitHubException(503, "Veza sa GitHub-om nije uspela ili je isteklo vreme cekanja");
        }
    }

    // Jedinstvena greska za neispravan odgovor GitHub-a ili SHA.
    private GitHubException malformed() {
        return new GitHubException(502, "GitHub je vratio neispravan odgovor ili nedostaje sacuvana verzija");
    }

    // Jedinstvena greska za prekoracena ogranicenja fajlova i arhive.
    private GitHubException limit() {
        return new GitHubException(413, "Projekat prelazi granicu od 200 fajlova, 2 MiB po fajlu ili 10 MiB ukupno");
    }

    // Signal za ponovni pokusaj kada se grana pomeri tokom upisa.
    private static final class RefConflict extends RuntimeException {}
}

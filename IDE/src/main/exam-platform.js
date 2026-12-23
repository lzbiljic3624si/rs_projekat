'use strict';

const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { pipeline } = require('node:stream/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { userInfo } = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { promisify } = require('node:util');
const { unzipSync, zipSync } = require('fflate');

const runFile = promisify(execFile);
const REVISION = 'X-Radna-Revizija';
const SESSION_EXPIRED = 'Prijava nije važeća. Prijavite se ponovo.';
const FILE_LIMIT = 2 * 1024 * 1024;
const TOTAL_LIMIT = 10 * 1024 * 1024;
const FILE_COUNT = 200;
const IGNORED = new Set(['.git', '.idea', '.vscode', '.gradle', 'node_modules', 'target', 'out', 'build', 'dist']);
const OPERATIONS = {
  GET: /^\/(?:studenti(?:\/me)?|prijave\/(?:moje|grupa\/\d+|predmet\/\d+\/rok\/\d+)|predmet\/all|predaje-predmet\/moji|rokovi|termini|grupe|ucionice|zadaci\/(?:grupa|predmet)\/\d+|rad\/(?:moj|\d+|predmet\/\d+)|(?:komentar|poeni-na-liniji)\/rad\/\d+)$/,
  POST: /^\/(?:prijave\/(?:grupa\/\d+(?:\/spisak)?|predmet\/\d+\/rok\/\d+\/spisak)|rad\/\d+\/(?:zapocni|oceni)|(?:komentar|poeni-na-liniji)\/rad\/\d+)$/,
  DELETE: /^\/(?:komentar\/[1-9]\d*|poeni-na-liniji\/[1-9]\d*|prijave\/delete\/[1-9]\d*)$/,
};

function projectPath(value) {
  if (typeof value !== 'string' || value.length > 500 || /[\\:*?"<>|\p{Cc}]/u.test(value) ||
      value.split('/').some((part) => !part || part === '.' || part === '..' ||
        part.toLowerCase() === '.git' || /[. ]$/.test(part) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(part.split('.')[0].trimEnd()))) {
    throw new Error('Neispravna relativna putanja projekta: ' + value);
  }
  return value;
}

// Cita studentski nalog iz operativnog sistema za popunjavanje prijave.
async function initialIdentity() {
  const configured = process.env.VIMKOD_EMAIL || process.env.USERPRINCIPALNAME || process.env.EMAIL;
  if (configured) return { email: configured };

  const username = userInfo().username;
  if (username.includes('@')) return { email: username };

  if (process.platform === 'win32' && process.env.SystemRoot) {
    const whoami = path.join(process.env.SystemRoot, 'System32', 'whoami.exe');
    const result = await runFile(whoami, ['/upn'], { windowsHide: true, timeout: 2000 }).catch(() => null);
    const upn = result?.stdout.trim();
    if (upn && /^[^\s@]+@[^\s@]+$/.test(upn)) return { email: upn };
  }

  const domain = process.env.VIMKOD_EMAIL_DOMAIN;
  return { email: domain ? `${username}@${domain}` : '' };
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function projectFiles(root) {
  const files = [];
  let bytes = 0;
  async function scan(dir, relative) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (entry.name.startsWith('.vimkod-') || IGNORED.has(entry.name.toLowerCase()) || /\.class$/i.test(entry.name)) continue;
      const absolute = path.join(dir, entry.name);
      const name = projectPath(relative + entry.name);
      if (entry.isDirectory()) {
        await scan(absolute, name + '/');
        continue;
      }
      if (!entry.isFile()) throw new Error('Simbolička veza ili poseban fajl u projektu: ' + name);
      const handle = await fs.open(absolute, 'r');
      try {
        const content = Buffer.alloc(FILE_LIMIT + 1);
        let bytesRead = 0;
        while (bytesRead < content.length) {
          const result = await handle.read(content, bytesRead, content.length - bytesRead, bytesRead);
          if (!result.bytesRead) break;
          bytesRead += result.bytesRead;
        }
        if (bytesRead > FILE_LIMIT) throw new Error('Fajl je veći od 2 MiB: ' + name);
        bytes += bytesRead;
        if (bytes > TOTAL_LIMIT || files.length === FILE_COUNT) throw new Error('Projekat može imati do 200 fajlova i 10 MiB.');
        files.push({ name, content: content.subarray(0, bytesRead) });
      } finally {
        await handle.close();
      }
    }
  }
  await scan(root, '');
  if (!files.length) throw new Error('Folder projekta nema fajlove za slanje.');
  return files;
}

function archiveFiles(bytes) {
  let total = 0;
  const names = new Set();
  const entries = unzipSync(new Uint8Array(bytes), {
    filter({ name, originalSize }) {
      if (name.endsWith('/')) return false;
      projectPath(name);
      const key = name.toLowerCase();
      total += originalSize;
      if (originalSize > FILE_LIMIT || total > TOTAL_LIMIT || names.size === FILE_COUNT || names.has(key)) {
        throw new Error('Arhiva projekta ima ponovljene putanje ili prekoračuje ograničenja.');
      }
      names.add(key);
      return true;
    },
  });
  if (!names.size) throw new Error('Arhiva projekta je prazna.');
  return Object.entries(entries).map(([name, content]) => ({ name, content }));
}

async function unpack(bytes, destination) {
  const files = archiveFiles(bytes);
  for (const { name, content } of files) {
    const file = path.join(destination, projectPath(name));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content, { flag: 'wx' });
  }
  return files;
}

function addFiles(form, files) {
  for (const { name, content } of files) {
    form.append('paths', name);
    form.append('files', new Blob([content]), name.split('/').at(-1));
  }
  return form;
}

function fingerprint(files) {
  const hash = createHash('sha256');
  for (const file of [...files].sort((a, b) => a.name < b.name ? -1 : Number(a.name > b.name))) {
    hash.update(JSON.stringify([file.name, file.content.length]));
    hash.update(file.content);
  }
  return hash.digest('hex');
}

// Veza IDE-a sa REST API-jem i lokalnim projektima za polaganje.
class ExamPlatform {
  constructor({ workspace, dataPath, fetcher = globalThis.fetch }) {
    this.workspace = workspace;
    this.dataPath = dataPath;
    this.fetch = fetcher;
    this.session = null;
    this.active = null;
    this.reviewBlockedUntil = 0;
    this.pending = false;
  }

  async api(route, { method = 'GET', body, revision, token, timeout = 60_000 } = {}) {
    if (token === undefined) {
      await this.renewSession();
      token = this.session?.token;
    }
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (revision) headers[REVISION] = revision;
    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    let response;
    try {
      response = await this.fetch(this.base + '/api' + route, {
        method, headers, body, redirect: 'error', signal: AbortSignal.timeout(timeout),
      });
    } catch {
      throw new Error('Veza sa serverom nije dostupna. Proverite adresu i pokušajte ponovo.');
    }
    if (!response.ok) {
      if (token && response.status === 401) throw new Error(SESSION_EXPIRED);
      const details = await response.json().catch(() => ({}));
      throw new Error(details.message || details.detail ||
        (response.status === 401 ? 'Prijava nije važeća. Prijavite se ponovo.' : 'Server je vratio grešku ' + response.status + '.'));
    }
    return response;
  }

  async renewSession() {
    const session = this.session;
    if (!session?.expiresAt || Date.now() < session.renewAt) return;
    if (!this.renewing) {
      this.renewing = (async () => {
        try {
          const response = await this.api('/auth/obnovi', { method: 'POST', token: session.token, timeout: 5_000 });
          const next = await response.json();
          if (this.session === session && next.token && next.email === session.email) {
            const renewed = this.loginSession(next, session.email);
            if (renewed.uloga === session.uloga) {
              if (renewed.expiresAt <= session.expiresAt) renewed.renewAt = renewed.expiresAt;
              this.session = renewed;
            }
          }
        } catch {
          // Ako obnova trenutno ne uspe, važeći token i dalje može da se koristi.
        } finally {
          this.renewing = null;
        }
      })();
    }
    await this.renewing;
    if (this.session === session && Date.now() >= session.expiresAt) throw new Error(SESSION_EXPIRED);
  }

  loginSession({ token, uloga, profesor, email, istice }, fallbackEmail) {
    const expiresAt = typeof istice === 'number' && istice < 1e12 ? istice * 1000
      : new Date(istice ?? NaN).getTime();
    const now = Date.now();
    const examRole = uloga === 'SUPERADMIN' && profesor === true ? 'PROFESOR' : uloga;
    return { token, uloga: examRole, email: email || fallbackEmail, expiresAt,
      renewAt: expiresAt - Math.min(120_000, Math.max(5_000, (expiresAt - now) / 2)) };
  }

  configureBase() {
    if (this.pending) throw new Error('Sačekajte završetak slanja.');
    const url = new URL(process.env.VIMKOD_API_URL || 'http://127.0.0.1:6768');
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
        url.username || url.password || url.search || url.hash) {
      throw new Error('VIMKOD_API_URL mora biti HTTPS adresa ili lokalni HTTP server.');
    }
    this.base = url.href.replace(/\/$/, '');
  }

  // Prijavljuje studenta ili nastavnika na REST API.
  async login(email, lozinka, resume = false) {
    this.configureBase();
    const response = await this.api('/auth/login', { method: 'POST', body: { email, lozinka }, token: null });
    const session = this.loginSession(await response.json(), email);
    if (!session.token || !['STUDENT', 'PROFESOR'].includes(session.uloga)) throw new Error('Nalog nema ulogu za polaganje ili ocenjivanje.');
    if (resume && (session.email !== this.session?.email || session.uloga !== this.session?.uloga)) {
      throw new Error('Prijavite se istim nalogom da nastavite otvoreni rad.');
    }
    if (session.email !== this.session?.email) this.reviewBlockedUntil = 0;
    this.session = session;
    if (!resume) this.active = null;
    return { uloga: session.uloga, email: session.email };
  }

  async loginWindowsDemo() {
    this.configureBase();
    const response = await this.api('/auth/windows-demo', { method: 'POST', token: null });
    const result = await response.json();
    const { token, uloga, email } = result;
    if (!token || uloga !== 'STUDENT' || typeof email !== 'string' || !email) {
      throw new Error('Windows demo prijava nije vratila studentski nalog.');
    }
    if (email !== this.session?.email) this.reviewBlockedUntil = 0;
    this.session = this.loginSession(result, email);
    this.active = null;
    return { uloga, email };
  }

  logout() {
    if (this.pending) throw new Error('Sačekajte završetak slanja.');
    this.session = null;
    this.active = null;
    this.reviewSnapshot = null;
  }

  async request(method, route, body) {
    if (!this.session) throw new Error('Prvo se prijavite.');
    if (typeof route !== 'string' || !Object.hasOwn(OPERATIONS, method) ||
        !OPERATIONS[method].test(route.split('?')[0]) || route.includes('#') || route.length > 600) {
      throw new Error('Nepodržan zahtev platforme.');
    }
    if (method === 'DELETE') this.verifyRole('PROFESOR');
    const response = await this.api(route, { method, body });
    return response.status === 204 ? null : response.json();
  }

  verifyRole(role) {
    if (this.session?.uloga !== role) throw new Error('Za ovu akciju je potrebna odgovarajuća prijava.');
  }

  contains(directory, target) {
    const relative = path.relative(directory, target);
    return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
  }

  isStudentReviewBlocked() {
    return this.session?.uloga === 'STUDENT' && (this.active || performance.now() < this.reviewBlockedUntil);
  }

  localReviewRoot(profile = this.dataPath()) {
    return path.join(profile, 'pregledi', 'lokalne-kopije');
  }

  isReviewPath(target) {
    return this.contains(path.join(this.dataPath(), 'pregledi'), target);
  }

  // Sprecava studenta da cita tudje radove tokom polaganja.
  assertCanRead(target) {
    if (this.contains(this.localReviewRoot(), target)) this.verifyRole('PROFESOR');
    if (this.isStudentReviewBlocked()
        && (this.isReviewPath(target)
          || (this.contains(path.join(this.dataPath(), 'ispiti'), target)
            && (!this.active || !this.contains(this.active.directory, target))))) {
      throw new Error('Pregled predaja je dostupan posle završetka termina.');
    }
    return target;
  }

  assertCanRun(target) {
    if (this.contains(path.join(this.dataPath(), 'ispiti'), target) && (!this.active || !this.contains(this.active.directory, target)
        || this.active.finalizing || performance.now() >= this.active.deadline)) {
      throw new Error('Pokretanje ispitnog rada je dozvoljeno samo dok je ispit u toku.');
    }
    if (this.contains(this.localReviewRoot(), target)) return this.assertCanRead(target);
    if (this.isReviewPath(target)) {
      throw new Error('Ova kopija je dostupna samo za pregled.');
    }
    return target;
  }

  // Profesor pokreće program i iz pregleda. Terminal i dalje koristi strožu proveru assertCanRun.
  assertCanRunProgram(target) {
    return this.isReviewPath(target) && this.session?.uloga === 'PROFESOR' ? target : this.assertCanRun(target);
  }

  assertCanWrite(target) {
    if (this.contains(this.localReviewRoot(), target)) return this.assertCanRead(target);
    if ((this.contains(path.join(this.dataPath(), 'ispiti'), target) && (!this.active || this.active.finalizing
        || !this.contains(this.active.directory, target))) || this.isReviewPath(target)) {
      throw new Error('Ova kopija ispitnog rada je dostupna samo za čitanje.');
    }
    return target;
  }

  // Pravi novu Java datoteku u aktivnom studentskom radu.
  async newSource() {
    if (!this.active) throw new Error('Prvo započnite ispit.');
    const directory = this.assertCanRun(this.active.directory);
    for (let number = 1; ; number++) {
      const name = 'NoviProgram' + (number === 1 ? '' : number);
      const target = path.join(directory, name + '.java');
      try {
        await fs.writeFile(this.assertCanWrite(target), `class ${name} {\n}\n`, { flag: 'wx' });
        return target;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
  }

  // Preuzima zadatak ili radnu kopiju i otvara projekat lokalno.
  async prepare(zadatakId, serverCopy) {
    this.verifyRole('STUDENT');
    if (this.pending) throw new Error('Sačekajte završetak slanja.');
    const attempt = await this.request('POST', '/rad/' + id(zadatakId) + '/zapocni');
    const remaining = Date.parse(attempt.krajTermina) - Date.parse(attempt.vremeServera);
    const grace = Date.parse(attempt.krajPredaje) - Date.parse(attempt.vremeServera);
    if (!Number.isFinite(remaining) || !Number.isFinite(grace)) throw new Error('Server nije vratio ispravan kraj termina.');
    const responseTime = performance.now();
    const deadline = responseTime + remaining;
    this.reviewBlockedUntil = deadline;
    this.reviewRequest = null;
    const account = createHash('sha256').update(this.base + '\n' + attempt.rad.student.id).digest('hex');
    const folder = path.join(this.dataPath(), 'ispiti', account, String(id(attempt.rad.id)));
    const selected = path.join(folder, 'aktivna');
    let version = null;
    let revision;
    if (!serverCopy && await exists(selected)) {
      const name = (await fs.readFile(selected, 'utf8')).trim();
      if (!/^verzija-[A-Za-z0-9]+$/.test(name)) throw new Error('Lokalni zapis radne kopije nije ispravan.');
      version = path.join(folder, name);
      revision = (await fs.readFile(path.join(version, 'revizija'), 'utf8')).trim();
    } else {
      const response = await this.api('/rad/' + id(attempt.rad.id) + '/radna-kopija');
      revision = response.headers.get(REVISION);
      if (!revision) throw new Error('Server nije vratio reviziju projekta.');
      await fs.mkdir(folder, { recursive: true });
      version = await fs.mkdtemp(path.join(folder, 'verzija-'));
      const project = path.join(version, 'projekat');
      await fs.mkdir(project);
      await unpack(await response.arrayBuffer(), project);
      await fs.writeFile(path.join(version, 'revizija'), revision, { flag: 'wx' });
      await atomicText(selected, path.basename(version));
    }
    const directory = path.join(version, 'projekat');
    const statePath = path.join(version, 'revizija');
    const attemptPath = path.join(version, 'slanje-u-toku');
    const attempted = await fs.readFile(attemptPath, 'utf8').catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    this.workspace.allowDirectory(directory);
    this.active = { directory, statePath, attemptPath, attempted, revision, radId: attempt.rad.id, hash: null, deadline };
    const elapsed = performance.now() - responseTime;
    return { ...attempt, directory, preostaloTermina: remaining - elapsed, preostaloPredaje: grace - elapsed };
  }

  // Salje radnu verziju ili zavrsnu predaju na platformu.
  async sync(final, poIsteku = false) {
    this.verifyRole('STUDENT');
    if (this.pending || !this.active) throw new Error('Prvo otvorite rad i sačekajte prethodno slanje.');
    this.pending = true;
    const work = this.active;
    work.finalizing = final;
    try {
      const files = await projectFiles(work.directory);
      const hash = fingerprint(files);
      if (!final && hash === work.hash) {
        await this.renewSession();
        return { unchanged: true };
      }
      const route = '/rad/' + work.radId + (final ? '/predaj' : '/radna-kopija');
      let response;
      try {
        // Posle izgubljene potvrde prihvatamo samo verziju čiji smo sadržaj već poslali.
        if (work.attempted && work.attempted !== hash) {
          const candidate = await this.api('/rad/' + work.radId + '/radna-kopija');
          const revision = candidate.headers.get(REVISION);
          if (revision !== work.revision) {
            if (!revision || fingerprint(archiveFiles(await candidate.arrayBuffer())) !== work.attempted) {
              throw new Error('Na serveru je druga radna kopija. Otvorite je za poređenje. Lokalni fajlovi su sačuvani.');
            }
            await atomicText(work.statePath, revision);
            work.revision = revision;
          }
        }
        if (!final) {
          await atomicText(work.attemptPath, hash);
          work.attempted = hash;
        }
        const body = addFiles(new FormData(), files);
        if (final && poIsteku) body.append('poIsteku', 'true');
        response = await this.api(route, {
          method: final ? 'POST' : 'PUT',
          body,
          revision: work.revision,
        });
      } catch (error) {
        if (!final) throw error;
        const current = await this.request('GET', '/rad/' + work.radId).catch(() => null);
        if (!current || !['PREDAT', 'OCENJEN'].includes(current.status)) throw error;
        const matches = await this.api('/rad/' + work.radId + '/download')
          .then(async (archive) => fingerprint(archiveFiles(await archive.arrayBuffer())) === hash)
          .catch(() => null);
        this.active = null;
        return { rad: current, matches };
      }
      if (final) {
        const rad = await response.json();
        this.active = null;
        return { rad };
      }
      const revision = response.headers.get(REVISION);
      if (!revision) throw new Error('Server nije potvrdio reviziju radne kopije.');
      work.revision = revision;
      await atomicText(work.statePath, revision);
      await fs.rm(work.attemptPath, { force: true });
      work.attempted = null;
      work.hash = hash;
      return { unchanged: false, revision };
    } finally {
      work.finalizing = false;
      this.pending = false;
    }
  }

  // Nastavnik salje pripremljeni projekat kao zadatak.
  async publish(naziv, grupaId, folder) {
    this.verifyRole('PROFESOR');
    const directory = await fs.realpath(folder);
    const copies = this.localReviewRoot();
    const physicalCopies = this.localReviewRoot(await fs.realpath(this.dataPath()));
    if ([copies, physicalCopies].some((root) => this.contains(root, directory) || this.contains(directory, root))) {
      throw new Error('Lokalne kopije predaja ne mogu da se objave kao zadatak.');
    }
    const files = await projectFiles(directory);
    const form = new FormData();
    form.append('naziv', naziv);
    form.append('grupaId', String(id(grupaId)));
    const response = await this.api('/zadaci/objavi', { method: 'POST', body: addFiles(form, files) });
    return response.json();
  }

  // Preuzima studentski rad za pregled u editoru.
  async review(itemId, task) {
    if (!this.session) throw new Error('Prvo se prijavite.');
    if (task) this.verifyRole('PROFESOR');
    if (this.isStudentReviewBlocked()) {
      throw new Error('Pregled predaja je dostupan posle završetka termina.');
    }
    const session = this.session;
    const request = {};
    this.reviewRequest = request;
    this.reviewSnapshot = null;
    const response = await this.api((task ? '/zadaci/' : '/rad/') + id(itemId) + '/download');
    const bytes = Buffer.from(await response.arrayBuffer());
    const root = path.join(this.dataPath(), 'pregledi');
    await fs.mkdir(root, { recursive: true });
    const directory = await fs.mkdtemp(path.join(root, (task ? 'zadatak-' : 'rad-') + itemId + '-'));
    const files = await unpack(bytes, directory);
    if (this.session !== session || this.reviewRequest !== request) throw new Error('Pregled je promenjen.');
    this.workspace.allowDirectory(directory);
    if (!task && session.uloga === 'PROFESOR') {
      this.reviewSnapshot = { directory, bytes: zipSync(Object.fromEntries(files.map(({ name, content }) => [name, content]))), session };
    }
    return directory;
  }

  snapshotForCopy(directory) {
    this.verifyRole('PROFESOR');
    const snapshot = this.reviewSnapshot;
    if (!snapshot || snapshot.session !== this.session || snapshot.directory !== directory) {
      throw new Error('Otvorite predati rad koji želite da testirate.');
    }
    return snapshot;
  }

  async copyReviewLocally(directory) {
    const snapshot = this.snapshotForCopy(directory);
    const root = this.localReviewRoot();
    await fs.mkdir(root, { recursive: true });
    const copy = await fs.mkdtemp(path.join(root, path.basename(directory) + '-'));
    try {
      await unpack(snapshot.bytes, copy);
      if (this.snapshotForCopy(directory) !== snapshot) throw new Error('Pregled je promenjen.');
      this.workspace.allowDirectory(copy);
      return copy;
    } catch (error) {
      await fs.rm(copy, { recursive: true, force: true });
      throw error;
    }
  }

  closeReview(directory) {
    if (this.reviewSnapshot?.directory === directory) this.reviewSnapshot = null;
  }

  // Filtrira i preuzima vise studentskih resenja.
  async download(predmetId, filters, destination) {
    this.verifyRole('PROFESOR');
    const query = new URLSearchParams();
    for (const key of ['rokId', 'terminId', 'grupaId', 'ucionicaId', 'studentId']) {
      if (filters[key]) query.set(key, String(id(filters[key])));
    }
    for (const [key, maxLength] of Object.entries({ smer: 20, brojIndeksa: 6, godinaUpisa: 4 })) {
      const value = filters[key];
      if (value == null) continue;
      if (typeof value !== 'string' || value.length > maxLength) throw new Error('Neispravan filter studenta.');
      if (value.trim()) query.set(key, value.trim());
    }
    const response = await this.api('/rad/predmet/' + id(predmetId) + '/resenja.zip?' + query, { timeout: 300_000 });
    const temporary = destination + '.' + randomUUID();
    try {
      await pipeline(response.body, createWriteStream(temporary, { flags: 'wx' }));
      await fs.rename(temporary, destination);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }
}

async function atomicText(destination, value) {
  const temporary = destination + '.' + randomUUID();
  try {
    await fs.writeFile(temporary, value, { flag: 'wx' });
    await fs.rename(temporary, destination);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

function id(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('Izaberite ispravnu stavku.');
  return value;
}

module.exports = { ExamPlatform, initialIdentity, projectPath, projectFiles, unpack };

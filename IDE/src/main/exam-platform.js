'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { userInfo } = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { promisify } = require('node:util');
const { unzipSync } = require('fflate');

const runFile = promisify(execFile);
const REVISION = 'X-Radna-Revizija';
const FILE_LIMIT = 2 * 1024 * 1024;
const TOTAL_LIMIT = 10 * 1024 * 1024;
const FILE_COUNT = 200;
const IGNORED = new Set(['.git', '.idea', '.vscode', '.gradle', 'node_modules', 'target', 'out', 'build', 'dist']);
const OPERATIONS = {
  GET: /^\/(?:studenti(?:\/me)?|prijave\/(?:moje|grupa\/\d+|predmet\/\d+\/rok\/\d+)|predmet\/all|predaje-predmet\/moji|rokovi|termini|grupe|ucionice|zadaci\/(?:grupa|predmet)\/\d+|rad\/(?:moj|\d+|predmet\/\d+)|komentar\/rad\/\d+)$/,
  POST: /^\/(?:prijave\/(?:grupa\/\d+(?:\/spisak)?|predmet\/\d+\/rok\/\d+\/spisak)|rad\/\d+\/zapocni|komentar\/rad\/\d+)$/,
  DELETE: /^\/(?:komentar\/[1-9]\d*|prijave\/delete\/[1-9]\d*)$/,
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
  for (const { name, content } of archiveFiles(bytes)) {
    const file = path.join(destination, projectPath(name));
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content, { flag: 'wx' });
  }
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

class ExamPlatform {
  constructor({ workspace, dataPath, fetcher = globalThis.fetch }) {
    this.workspace = workspace;
    this.dataPath = dataPath;
    this.fetch = fetcher;
    this.session = null;
    this.active = null;
    this.pending = false;
  }

  async api(route, { method = 'GET', body, revision, token = this.session?.token } = {}) {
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
        method, headers, body, redirect: 'error', signal: AbortSignal.timeout(60000),
      });
    } catch {
      throw new Error('Veza sa serverom nije dostupna. Proverite adresu i pokušajte ponovo.');
    }
    if (!response.ok) {
      const details = await response.json().catch(() => ({}));
      throw new Error(details.message || details.detail ||
        (response.status === 401 ? 'Prijava nije važeća. Prijavite se ponovo.' : 'Server je vratio grešku ' + response.status + '.'));
    }
    return response;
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

  async login(email, lozinka) {
    this.configureBase();
    const response = await this.api('/auth/login', { method: 'POST', body: { email, lozinka }, token: null });
    const { token, uloga, email: confirmedEmail } = await response.json();
    if (!token || !['STUDENT', 'PROFESOR'].includes(uloga)) throw new Error('Nalog nema ulogu za polaganje ili ocenjivanje.');
    this.session = { token, uloga, email: confirmedEmail || email };
    this.active = null;
    return { uloga, email: this.session.email };
  }

  async loginWindowsDemo() {
    this.configureBase();
    const response = await this.api('/auth/windows-demo', { method: 'POST', token: null });
    const { token, uloga, email } = await response.json();
    if (!token || uloga !== 'STUDENT' || typeof email !== 'string' || !email) {
      throw new Error('Windows demo prijava nije vratila studentski nalog.');
    }
    this.session = { token, uloga, email };
    this.active = null;
    return { uloga, email };
  }

  logout() {
    if (this.pending) throw new Error('Sačekajte završetak slanja.');
    this.session = null;
    this.active = null;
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

  assertCanRun(target) {
    if (this.contains(path.join(this.dataPath(), 'ispiti'), target) && (!this.active || !this.contains(this.active.directory, target)
        || this.active.finalizing || performance.now() >= this.active.deadline)) {
      throw new Error('Pokretanje ispitnog rada je dozvoljeno samo dok je ispit u toku.');
    }
    if (this.contains(path.join(this.dataPath(), 'pregledi'), target)) {
      throw new Error('Ova kopija je dostupna samo za pregled.');
    }
    return target;
  }

  assertCanWrite(target) {
    if ((this.contains(path.join(this.dataPath(), 'ispiti'), target) && (!this.active || this.active.finalizing
        || !this.contains(this.active.directory, target))) || this.contains(path.join(this.dataPath(), 'pregledi'), target)) {
      throw new Error('Ova kopija ispitnog rada je dostupna samo za čitanje.');
    }
    return target;
  }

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

  async prepare(zadatakId, serverCopy) {
    this.verifyRole('STUDENT');
    if (this.pending) throw new Error('Sačekajte završetak slanja.');
    const attempt = await this.request('POST', '/rad/' + id(zadatakId) + '/zapocni');
    const remaining = Date.parse(attempt.krajTermina) - Date.parse(attempt.vremeServera);
    const grace = Date.parse(attempt.krajPredaje) - Date.parse(attempt.vremeServera);
    if (!Number.isFinite(remaining) || !Number.isFinite(grace)) throw new Error('Server nije vratio ispravan kraj termina.');
    const responseTime = performance.now();
    const deadline = responseTime + remaining;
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
    this.workspace.allowDirectory(directory);
    this.active = { directory, statePath, revision, radId: attempt.rad.id, hash: null, deadline };
    const elapsed = performance.now() - responseTime;
    return { ...attempt, directory, preostaloTermina: remaining - elapsed, preostaloPredaje: grace - elapsed };
  }

  async sync(final, poIsteku = false) {
    this.verifyRole('STUDENT');
    if (this.pending || !this.active) throw new Error('Prvo otvorite rad i sačekajte prethodno slanje.');
    this.pending = true;
    const work = this.active;
    work.finalizing = final;
    try {
      const files = await projectFiles(work.directory);
      const hash = fingerprint(files);
      if (!final && hash === work.hash) return { unchanged: true };
      const route = '/rad/' + work.radId + (final ? '/predaj' : '/radna-kopija');
      let response;
      try {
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
      work.hash = hash;
      return { unchanged: false };
    } finally {
      work.finalizing = false;
      this.pending = false;
    }
  }

  async publish(naziv, grupaId, folder) {
    this.verifyRole('PROFESOR');
    const files = await projectFiles(folder);
    const form = new FormData();
    form.append('naziv', naziv);
    form.append('grupaId', String(id(grupaId)));
    const response = await this.api('/zadaci/objavi', { method: 'POST', body: addFiles(form, files) });
    return response.json();
  }

  async review(itemId, task) {
    if (!this.session) throw new Error('Prvo se prijavite.');
    if (task) this.verifyRole('PROFESOR');
    const response = await this.api((task ? '/zadaci/' : '/rad/') + id(itemId) + '/download');
    const root = path.join(this.dataPath(), 'pregledi');
    await fs.mkdir(root, { recursive: true });
    const directory = await fs.mkdtemp(path.join(root, (task ? 'zadatak-' : 'rad-') + itemId + '-'));
    await unpack(await response.arrayBuffer(), directory);
    this.workspace.allowDirectory(directory);
    return directory;
  }

  async download(predmetId, filters, destination) {
    this.verifyRole('PROFESOR');
    const query = new URLSearchParams();
    for (const key of ['rokId', 'terminId', 'grupaId', 'ucionicaId', 'studentId']) {
      if (filters[key]) query.set(key, String(id(filters[key])));
    }
    const response = await this.api('/rad/predmet/' + id(predmetId) + '/resenja.zip?' + query);
    const temporary = destination + '.' + randomUUID();
    try {
      await fs.writeFile(temporary, Buffer.from(await response.arrayBuffer()), { flag: 'wx' });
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

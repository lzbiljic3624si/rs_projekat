/**
 * ============================================================================
 *  workspace.js — pristup fajlovima uz proveru dozvoljenih putanja
 * ============================================================================
 *
 *  BEZBEDNOSNO PRAVILO BR. 1 U ELECTRONU: "Ne veruj rendereru."
 *  Renderer prikazuje sadržaj (HTML/JS) i, ako ikad dođe do XSS propusta,
 *  napadač bi mogao da pošalje IPC poruku "pročitaj C:\Users\...\lozinke.txt".
 *  Zato main proces pamti koje je foldere/fajlove KORISNIK izabrao kroz
 *  sistemski dijalog i odbija svaku putanju van njih (princip najmanjih
 *  privilegija).
 *
 *  Modul ne zavisi od Electrona — testira se u Node-u (test/workspace.test.js).
 */
'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { keywords } = require('../renderer/js/lint/java-linter');

/** Folderi koje ne prikazujemo u Explorer-u (build izlaz, alati, sistem). */
const HIDDEN_NAMES = new Set(['node_modules', 'target', 'out', 'build', '__pycache__']);
/** Fajlovi koje ne prikazujemo — binarni izlaz kompajliranja. */
const HIDDEN_EXTENSIONS = new Set(['.class', '.jar']);
/** Monaco je editor teksta; ogroman fajl bi usporio ceo prozor. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const JAVA_RESERVED = new Set([...keywords, '_', 'true', 'false', 'null', 'var', 'record', 'yield', 'sealed', 'permits']);

class AccessDeniedError extends Error {
  constructor(target) {
    super(`Pristup odbijen: "${target}" nije u folderu koji ste otvorili.`);
    this.name = 'AccessDeniedError';
  }
}

class Workspace {
  #writes = new Map();

  constructor() {
    /** @type {Set<string>} apsolutne putanje dozvoljenih foldera */
    this.roots = new Set();
    /** @type {Set<string>} pojedinačni fajlovi otvoreni kroz dijalog */
    this.files = new Set();
  }

  allowDirectory(dir) {
    this.roots.add(path.resolve(dir));
  }

  allowFile(file) {
    this.files.add(path.resolve(file));
  }

  /** Da li je putanja unutar nekog dozvoljenog foldera (ili baš dozvoljen fajl)? */
  isAllowed(target) {
    if (typeof target !== 'string' || !target) return false;
    const abs = path.resolve(target);
    if (this.files.has(abs)) return true;
    for (const root of this.roots) {
      const rel = path.relative(root, abs);
      // '' = sam folder; '..' na početku = izlazak iz foldera; apsolutna = drugi disk (Windows)
      if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return true;
    }
    return false;
  }

  assertAllowed(target) {
    if (!this.isAllowed(target)) throw new AccessDeniedError(target);
    return path.resolve(target);
  }

  /**
   * Sadržaj foldera za Explorer: prvo folderi, pa fajlovi, abecedno
   * (srpska pravila sortiranja — "č" ide posle "c").
   */
  async listDirectory(dir) {
    const abs = this.assertAllowed(dir);
    const entries = await fsp.readdir(abs, { withFileTypes: true });
    return entries
      .filter((e) => !e.name.startsWith('.') && !HIDDEN_NAMES.has(e.name))
      .filter((e) => e.isDirectory() || e.isFile())
      .filter((e) => e.isDirectory() || !HIDDEN_EXTENSIONS.has(path.extname(e.name).toLowerCase()))
      .map((e) => ({ name: e.name, path: path.join(abs, e.name), type: e.isDirectory() ? 'directory' : 'file' }))
      .sort((a, b) =>
        a.type !== b.type ? (a.type === 'directory' ? -1 : 1) : a.name.localeCompare(b.name, 'sr', { numeric: true }),
      );
  }

  async search(root, query, inContents, openDocuments = new Map()) {
    const absolute = this.assertAllowed(root);
    if (!this.roots.has(absolute) || typeof query !== 'string' || query.length > 200) {
      throw new Error('Otvorite projekat i unesite do 200 znakova.');
    }
    const needle = query.trim().toLowerCase();
    if (!needle) return { hits: [], limited: false };
    const directories = [absolute];
    const hits = [];
    let visited = 0;
    let bytes = 0;
    while (directories.length) {
      const dir = directories.pop();
      for (const entry of await this.listDirectory(dir)) {
        if (++visited > 5000 || hits.length >= 100 || bytes >= 20 * 1024 * 1024) return { hits, limited: true };
        if (entry.type === 'directory') {
          directories.push(entry.path);
          continue;
        }
        const relative = path.relative(absolute, entry.path);
        if (!inContents) {
          if (relative.toLowerCase().includes(needle)) hits.push({ path: entry.path, relative });
          continue;
        }
        try {
          const info = await fsp.lstat(entry.path);
          if (!info.isFile() || info.size > 2 * 1024 * 1024) continue;
          const text = openDocuments.get(entry.path) ?? await this.readTextFile(entry.path);
          bytes += Buffer.byteLength(text);
          for (const [index, line] of text.split(/\r?\n/).entries()) {
            const column = line.toLowerCase().indexOf(needle);
            if (column < 0) continue;
            hits.push({ path: entry.path, relative, line: index + 1, column: column + 1, preview: line.trim().slice(0, 200) });
            if (hits.length === 100) return { hits, limited: true };
          }
        } catch (error) {
          if (!['ENOENT', 'EACCES', 'EPERM'].includes(error.code) && !error.message.startsWith('Ovo je binarni fajl')) throw error;
        }
      }
    }
    return { hits, limited: false };
  }

  async createJava(directory, qualifiedName, isPackage) {
    const source = this.assertAllowed(directory);
    if (typeof qualifiedName !== 'string' || qualifiedName.length > 200) throw new Error('Neispravan Java naziv.');
    const parts = qualifiedName.split('.');
    if (parts.some((part) => !/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(part) || JAVA_RESERVED.has(part))) {
      throw new Error('Unesite ispravno ime Java klase ili paketa, npr. rs.ispit.Resenje.');
    }
    const name = isPackage ? null : parts.pop();
    let folder = source;
    for (const part of parts) {
      folder = path.join(folder, part);
      await fsp.mkdir(folder).catch((error) => { if (error.code !== 'EEXIST') throw error; });
      if (!(await fsp.lstat(folder)).isDirectory()) throw new Error('Putanja paketa mora biti običan folder.');
    }
    if (!name) return null;
    const target = path.join(folder, name + '.java');
    const declaration = parts.length ? 'package ' + parts.join('.') + ';\n\n' : '';
    await fsp.writeFile(target, declaration + 'public class ' + name + ' {\n}\n', { flag: 'wx' });
    return target;
  }

  async readTextFile(file) {
    const abs = this.assertAllowed(file);
    const stat = await fsp.stat(abs);
    if (stat.size > MAX_FILE_BYTES) throw new Error(`Fajl je prevelik za editor (${Math.round(stat.size / 1024)} KB).`);
    const buffer = await fsp.readFile(abs);
    if (buffer.subarray(0, 8000).includes(0)) throw new Error('Ovo je binarni fajl — ne može da se otvori u editoru.');
    let text = buffer.toString('utf8');
    // Notepad ume da snimi UTF-8 sa BOM znakom na početku. Stari javac to prijavi
    // kao "illegal character: '\ufeff'", pa BOM uklanjamo (pri čuvanju ga ne pišemo).
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return text;
  }

  async writeTextFile(file, content) {
    const abs = this.assertAllowed(file);
    if (typeof content !== 'string') throw new TypeError('Sadržaj fajla mora biti tekst.');
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
    const previous = this.#writes.get(key) ?? Promise.resolve();
    // Ručno čuvanje, pokretanje i automatsko čuvanje mogu stići za isti fajl.
    const write = previous.catch(() => {}).then(() => this.#replaceTextFile(abs, content));
    this.#writes.set(key, write);
    try {
      await write;
      return abs;
    } finally {
      if (this.#writes.get(key) === write) this.#writes.delete(key);
    }
  }

  async #replaceTextFile(abs, content) {
    const temp = path.join(path.dirname(abs), '.vimkod-' + randomUUID());
    try {
      await fsp.writeFile(temp, content, { encoding: 'utf8', flag: 'wx' });
      for (let wait = 25; ; wait *= 2) {
        try {
          await fsp.rename(temp, abs);
          break;
        } catch (error) {
          if (process.platform !== 'win32' || wait > 200 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) {
            throw error;
          }
          await delay(wait);
        }
      }
    } finally {
      await fsp.rm(temp, { force: true });
    }
  }
}

module.exports = { Workspace, AccessDeniedError, MAX_FILE_BYTES };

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

/** Folderi koje ne prikazujemo u Explorer-u (build izlaz, alati, sistem). */
const HIDDEN_NAMES = new Set(['node_modules', 'target', 'out', 'build', '__pycache__']);
/** Fajlovi koje ne prikazujemo — binarni izlaz kompajliranja. */
const HIDDEN_EXTENSIONS = new Set(['.class', '.jar']);
/** Monaco je editor teksta; ogroman fajl bi usporio ceo prozor. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

class AccessDeniedError extends Error {
  constructor(target) {
    super(`Pristup odbijen: "${target}" nije u folderu koji ste otvorili.`);
    this.name = 'AccessDeniedError';
  }
}

class Workspace {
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
      .filter((e) => e.isDirectory() || !HIDDEN_EXTENSIONS.has(path.extname(e.name).toLowerCase()))
      .map((e) => ({ name: e.name, path: path.join(abs, e.name), type: e.isDirectory() ? 'directory' : 'file' }))
      .sort((a, b) =>
        a.type !== b.type ? (a.type === 'directory' ? -1 : 1) : a.name.localeCompare(b.name, 'sr', { numeric: true }),
      );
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
    const temp = path.join(path.dirname(abs), '.vimkod-' + randomUUID());
    try {
      await fsp.writeFile(temp, content, { encoding: 'utf8', flag: 'wx' });
      await fsp.rename(temp, abs);
    } finally {
      await fsp.rm(temp, { force: true });
    }
    return abs;
  }
}

module.exports = { Workspace, AccessDeniedError, MAX_FILE_BYTES };

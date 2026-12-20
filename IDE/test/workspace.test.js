/**
 * Testovi za src/main/workspace.js — provera putanja i rad sa fajlovima.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Workspace } = require('../src/main/workspace.js');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vimkod-ws-'));
}

test('dozvoljene su samo putanje unutar otvorenog foldera', () => {
  const root = tempDir();
  const ws = new Workspace();
  ws.allowDirectory(root);
  assert.equal(ws.isAllowed(path.join(root, 'Main.java')), true);
  assert.equal(ws.isAllowed(path.join(root, 'a', 'b', 'C.java')), true);
  assert.equal(ws.isAllowed(root), true);
  // pokušaj izlaska iz foldera
  assert.equal(ws.isAllowed(path.join(root, '..', 'tajna.txt')), false);
  // folder sa istim prefiksom imena NIJE unutar korena ("/tmp/abc" vs "/tmp/abc2")
  assert.equal(ws.isAllowed(root + '2'), false);
  assert.equal(ws.isAllowed(''), false);
  assert.equal(ws.isAllowed(undefined), false);
});

test('pojedinačno dozvoljen fajl', () => {
  const ws = new Workspace();
  const file = path.join(tempDir(), 'X.java');
  ws.allowFile(file);
  assert.equal(ws.isAllowed(file), true);
  assert.equal(ws.isAllowed(path.join(path.dirname(file), 'Y.java')), false);
});

test('listDirectory: folderi prvo, srpsko sortiranje, skriveni fajlovi', async () => {
  const root = tempDir();
  for (const f of ['b.java', 'č.java', 'c.java', 'A.class', '.git', 'node_modules', 'z-folder', 'a-folder']) {
    if (f.includes('folder') || f === '.git' || f === 'node_modules') fs.mkdirSync(path.join(root, f));
    else fs.writeFileSync(path.join(root, f), '');
  }
  const ws = new Workspace();
  ws.allowDirectory(root);
  const names = (await ws.listDirectory(root)).map((e) => e.name);
  assert.deepEqual(names, ['a-folder', 'z-folder', 'b.java', 'c.java', 'č.java']);
});

test('odbijen pristup van foldera', async () => {
  const ws = new Workspace();
  ws.allowDirectory(tempDir());
  await assert.rejects(ws.readTextFile(path.join(os.tmpdir(), 'nesto-drugo.txt')), /Pristup odbijen/);
  await assert.rejects(ws.writeTextFile(path.join(os.tmpdir(), 'nesto-drugo.txt'), 'x'), /Pristup odbijen/);
});

test('čitanje uklanja UTF-8 BOM, a binarni fajlovi se odbijaju', async () => {
  const root = tempDir();
  fs.writeFileSync(path.join(root, 'bom.java'), Buffer.from('﻿class A {}', 'utf8'));
  fs.writeFileSync(path.join(root, 'slika.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]));
  const ws = new Workspace();
  ws.allowDirectory(root);
  assert.equal(await ws.readTextFile(path.join(root, 'bom.java')), 'class A {}');
  await assert.rejects(ws.readTextFile(path.join(root, 'slika.png')), /binarni/);
});

test('upis i ponovno čitanje (srpska slova, \\r\\n ostaju netaknuti)', async () => {
  const root = tempDir();
  const ws = new Workspace();
  ws.allowDirectory(root);
  const file = path.join(root, 'Novi.java');
  await ws.writeTextFile(file, 'class Novi {\r\n  // čćžšđ\r\n}\r\n');
  assert.equal(await ws.readTextFile(file), 'class Novi {\r\n  // čćžšđ\r\n}\r\n');
});

test('istovremena čuvanja istog fajla ostavljaju poslednju verziju', async () => {
  const root = tempDir();
  const ws = new Workspace();
  ws.allowDirectory(root);
  const file = path.join(root, 'Main.java');
  await ws.writeTextFile(file, 'početni sadržaj');

  const versions = Array.from({ length: 64 }, (_, index) => 'verzija ' + index);
  await Promise.all(versions.map((content) => ws.writeTextFile(file, content)));

  assert.equal(await ws.readTextFile(file), versions.at(-1));
  assert.deepEqual(await fsp.readdir(root), ['Main.java']);
});

test('Windows ponavlja atomsko preimenovanje posle prolazne blokade', { skip: process.platform !== 'win32' }, async (t) => {
  const root = tempDir();
  const ws = new Workspace();
  ws.allowDirectory(root);
  const file = path.join(root, 'Main.java');
  await ws.writeTextFile(file, 'staro');
  const mockedRename = t.mock.method(fsp, 'rename');
  mockedRename.mock.mockImplementationOnce(async () => {
    assert.equal(await ws.readTextFile(file), 'staro');
    throw Object.assign(new Error('Fajl je zauzet'), { code: 'EPERM' });
  });

  await ws.writeTextFile(file, 'novo');
  assert.equal(mockedRename.mock.callCount(), 2);
  assert.equal(await ws.readTextFile(file), 'novo');
});

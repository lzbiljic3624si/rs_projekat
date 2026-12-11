'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { projectPath } = require('../src/main/exam-platform');

test('project files use portable relative paths', () => {
  assert.equal(projectPath('src/Vežba.java'), 'src/Vežba.java');
  for (const value of ['../x', 'src/../../x', '/etc/x', 'C:/x', 'src\\x', '.git/config', 'aux.txt', 'src/a.', 'src//a']) {
    assert.throws(() => projectPath(value), /putanj/i, value);
  }
});

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { zipSync, strToU8 } = require('fflate');
const { ExamPlatform, projectFiles, unpack } = require('../src/main/exam-platform');
const { Workspace } = require('../src/main/workspace');

const revisionHeader = 'X-Radna-Revizija';
const zip = (text) => zipSync({ 'src/Main.java': strToU8(text), 'resources/data.bin': Uint8Array.of(0, 255) });

test('local edits survive a failed upload and restart; remote recovery becomes the active copy', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vimkod-exam-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let revision = '0';
  let archive = zip('// TODO');
  let network = true;
  let submitted = false;
  let lastUpload = '';
  const fetcher = async (address, request) => {
    const route = new URL(address).pathname;
    if (route === '/api/auth/login') return Response.json({ token: 'test-token', uloga: 'STUDENT' });
    assert.equal(request.headers.Authorization, 'Bearer test-token');
    if (route === '/api/rad/5/zapocni') return Response.json({
      rad: { id: 8, student: { id: 7 } }, vremeServera: '2030-06-15T08:00:00Z',
      krajTermina: '2030-06-15T09:00:00Z', krajPredaje: '2030-06-15T09:05:00Z',
    });
    if (route === '/api/rad/8/radna-kopija' && request.method === 'GET') {
      return new Response(archive, { headers: { [revisionHeader]: revision } });
    }
    if (route === '/api/rad/8/radna-kopija') {
      if (!network) throw new Error('Disconnected');
      assert.equal(request.headers[revisionHeader], revision);
      const files = request.body.getAll('files');
      const names = request.body.getAll('paths');
      archive = zip(await files[names.indexOf('src/Main.java')].text());
      revision = 'saved';
      return new Response(null, { status: 204, headers: { [revisionHeader]: revision } });
    }
    if (route === '/api/rad/8/predaj') {
      assert.equal(request.headers[revisionHeader], revision);
      lastUpload = await request.body.getAll('files')[request.body.getAll('paths').indexOf('src/Main.java')].text();
      submitted = true;
      return Response.json({ id: 8, status: 'PREDAT' });
    }
    throw new Error('Unexpected route: ' + route);
  };

  const start = async () => {
    const platform = new ExamPlatform({ workspace: new Workspace(), dataPath: () => root, fetcher });
    await platform.login('student@example.com', 'test-password');
    return platform;
  };
  const initial = await start();
  const { directory } = await initial.prepare(5, false);
  const main = path.join(directory, 'src', 'Main.java');
  assert.equal(initial.assertCanRun(main), main);
  assert.equal(await fs.readFile(main, 'utf8'), '// TODO');
  await fs.writeFile(main, '// solution', 'utf8');
  network = false;
  await assert.rejects(initial.sync(false), /nije dostupna/);

  const restarted = await start();
  assert.equal((await restarted.prepare(5, false)).directory, directory);
  assert.equal(await fs.readFile(main, 'utf8'), '// solution');
  network = true;
  assert.deepEqual(await restarted.sync(false), { unchanged: false });
  assert.deepEqual(await restarted.sync(false), { unchanged: true });
  await fs.writeFile(main, '// newer local work', 'utf8');
  const restored = await restarted.prepare(5, true);
  assert.notEqual(restored.directory, directory);
  assert.equal(await fs.readFile(path.join(restored.directory, 'src', 'Main.java'), 'utf8'), '// solution');
  assert.equal(await fs.readFile(main, 'utf8'), '// newer local work');
  const secondRestart = await start();
  assert.equal((await secondRestart.prepare(5, false)).directory, restored.directory);
  assert.deepEqual(await secondRestart.sync(true), { rad: { id: 8, status: 'PREDAT' } });
  assert.equal(submitted, true);
  assert.equal(lastUpload, '// solution');
  assert.throws(() => secondRestart.assertCanRun(main), /samo dok je ispit u toku/);
});

test('ZIP validation rejects unsafe and conflicting names before writing', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vimkod-exam-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const entries of [
    { '../escape.java': strToU8('x') },
    { 'A.java': strToU8('x'), 'a.java': strToU8('y') },
    { 'large': new Uint8Array(2 * 1024 * 1024 + 1) },
  ]) {
    await assert.rejects(unpack(zipSync(entries), root));
    assert.deepEqual(await fs.readdir(root), []);
  }
  await unpack(zip('class Main {}'), root);
  await fs.mkdir(path.join(root, 'target'));
  await fs.writeFile(path.join(root, 'target', 'Main.class'), 'ignored');
  assert.deepEqual((await projectFiles(root)).map(({ name }) => name), ['resources/data.bin', 'src/Main.java']);
});

test('an earlier server submission does not confirm a different local version', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rcode-exam-recovery-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const main = path.join(root, 'Main.java');
  await fs.writeFile(main, 'class Main { /* poslednja izmena */ }');
  const responses = {
    '/api/rad/8/predaj': () => Response.json({ detail: 'Rad je zaključan.' }, { status: 409 }),
    '/api/rad/8': () => Response.json({ id: 8, status: 'PREDAT' }),
    '/api/rad/8/download': () => new Response(zipSync({ 'Main.java': strToU8('class Main {}') })),
  };
  const platform = new ExamPlatform({ workspace: new Workspace(), dataPath: () => root,
    fetcher: async (address) => responses[new URL(address).pathname]() });
  platform.base = 'http://127.0.0.1:6768';
  platform.session = { token: 'test-token', uloga: 'STUDENT' };
  platform.active = { directory: root, radId: 8, revision: '0' };

  assert.deepEqual(await platform.sync(true), { rad: { id: 8, status: 'PREDAT' }, matches: false });
  assert.equal(platform.active, null);
  assert.equal(await fs.readFile(main, 'utf8'), 'class Main { /* poslednja izmena */ }');
});

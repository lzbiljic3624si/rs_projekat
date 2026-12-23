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
const { zipSync, strToU8, unzipSync } = require('fflate');
const { ExamPlatform, projectFiles, unpack } = require('../src/main/exam-platform');
const { Workspace } = require('../src/main/workspace');

test('one renewal serves concurrent requests and signing in again keeps the active exam', async () => {
  let renewals = 0;
  let loginEmail = 'student@raf.rs';
  const exam = new ExamPlatform({ workspace: new Workspace(), dataPath: () => os.tmpdir(),
    fetcher: async (address, request) => {
      const route = new URL(address).pathname;
      if (route === '/api/auth/login') return Response.json({
        token: 'initial', uloga: 'STUDENT', email: loginEmail, istice: new Date(Date.now() + 3600_000),
      });
      if (route === '/api/auth/obnovi') {
        assert.equal(request.headers.Authorization, 'Bearer initial');
        renewals++;
        return Response.json({ token: 'renewed', uloga: 'STUDENT', email: loginEmail, istice: new Date(Date.now() + 7200_000) });
      }
      assert.equal(request.headers.Authorization, 'Bearer renewed');
      return Response.json([]);
    } });
  await exam.login(loginEmail, 'password');
  const active = { directory: 'student-work', revision: 'saved' };
  exam.active = active;
  exam.session.renewAt = Date.now();
  await Promise.all([exam.request('GET', '/rad/moj'), exam.request('GET', '/prijave/moje')]);
  assert.equal(renewals, 1);
  assert.equal(exam.active, active);

  loginEmail = 'different@raf.rs';
  await assert.rejects(exam.login(loginEmail, 'password', true), /istim nalogom/);
  assert.equal(exam.session.token, 'renewed');
  loginEmail = 'student@raf.rs';
  await exam.login(loginEmail, 'password', true);
  assert.equal(exam.active, active);
});

test('Windows demo login uses server-confirmed student identity without sending credentials', async () => {
  const exam = new ExamPlatform({ workspace: new Workspace(), dataPath: () => os.tmpdir(),
    fetcher: async (address, request) => {
      assert.equal(new URL(address).pathname, '/api/auth/windows-demo');
      assert.equal(request.method, 'POST');
      assert.equal(request.body, undefined);
      assert.equal(request.headers.Authorization, undefined);
      return Response.json({ token: 'demo-token', uloga: 'STUDENT', email: 'student@raf.rs' });
    } });
  assert.deepEqual(await exam.loginWindowsDemo(), { uloga: 'STUDENT', email: 'student@raf.rs' });
  assert.equal(exam.session.token, 'demo-token');
});

test('superadmin uses the professor view only with confirmed teaching rights', async () => {
  const email = 'superadmin@fakultet.rs';
  let profesor = false;
  let renewals = 0;
  const exam = new ExamPlatform({ workspace: new Workspace(), dataPath: () => os.tmpdir(),
    fetcher: async (address, request) => {
      const route = new URL(address).pathname;
      if (route === '/api/auth/login' || route === '/api/auth/obnovi') {
        if (route === '/api/auth/obnovi') renewals++;
        return Response.json({
          token: 'token-' + renewals, uloga: 'SUPERADMIN', profesor, email,
          istice: new Date(Date.now() + (renewals + 1) * 3600_000),
        });
      }
      assert.equal(route, '/api/rad/predmet/4');
      assert.equal(request.headers.Authorization, 'Bearer token-1');
      return Response.json([{ id: 11 }]);
    } });
  await assert.rejects(exam.login(email, 'password'), /Nalog nema ulogu/);
  profesor = true;
  assert.deepEqual(await exam.login(email, 'password'), { uloga: 'PROFESOR', email });
  exam.session.renewAt = Date.now();
  assert.deepEqual(await exam.request('GET', '/rad/predmet/4?rokId=10'), [{ id: 11 }]);
  assert.equal(renewals, 1);
});

const revisionHeader = 'X-Radna-Revizija';
const zip = (text) => zipSync({ 'src/Main.java': strToU8(text), 'resources/data.bin': Uint8Array.of(0, 255) });

test('student cannot open earlier submissions during the exam or after submitting early', async () => {
  const exam = new ExamPlatform({ workspace: new Workspace(), dataPath: () => os.tmpdir(),
    fetcher: async (address) => {
      assert.equal(new URL(address).pathname, '/api/auth/login');
      return Response.json({ token: 'student-token', uloga: 'STUDENT' });
    } });
  await exam.login('student@raf.rs', 'password');
  exam.active = { directory: 'student-work' };
  await assert.rejects(exam.review(8), /posle završetka termina/);
  const oldCopy = path.join(os.tmpdir(), 'pregledi', 'rad-8', 'Main.java');
  assert.throws(() => exam.assertCanRead(oldCopy), /posle završetka termina/);
  exam.active = null;
  exam.reviewBlockedUntil = performance.now() + 60_000;
  await assert.rejects(exam.review(8), /posle završetka termina/);
  exam.reviewBlockedUntil = 0;
  assert.equal(exam.assertCanRead(oldCopy), oldCopy);
});

test('professor can open filtered assignments and manage comments on read-only submissions', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rcode-review-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = new Workspace();
  const comment = { komentar: 'Proveri uslov', putanjaFajla: 'src/Main.java', brojLinije: 1 };
  const savedComment = { id: 19, ...comment };
  let role = 'PROFESOR';
  const fetcher = async (address, request) => {
    const url = new URL(address);
    if (url.pathname === '/api/auth/login') return Response.json({ token: 'test-token', uloga: role });
    assert.equal(request.headers.Authorization, 'Bearer test-token');
    switch (url.pathname) {
      case '/api/zadaci/predmet/4':
        assert.deepEqual(Object.fromEntries(url.searchParams), { rokId: '1', grupaId: '3' });
        return Response.json([{ id: 5 }]);
      case '/api/prijave/predmet/4/rok/1': return Response.json([{ id: 11 }]);
      case '/api/prijave/predmet/4/rok/1/spisak':
        assert.equal(request.method, 'POST');
        assert.deepEqual(JSON.parse(request.body), { emailovi: ['ana@test.rs'] });
        return Response.json([{ id: 11 }]);
      case '/api/prijave/delete/11':
        assert.equal(request.method, 'DELETE');
        return new Response(null, { status: 204 });
      case '/api/zadaci/5/download': return new Response(zip('// starter'));
      case '/api/rad/8/download': return new Response(zip('// submitted'));
      case '/api/rad/predmet/4/resenja.zip':
        assert.deepEqual(Object.fromEntries(url.searchParams), {
          rokId: '1', ucionicaId: '3', smer: 'si', brojIndeksa: '36', godinaUpisa: '2024',
        });
        return new Response(zip('// filtered'));
      case '/api/komentar/rad/8':
        assert.equal(request.method, 'POST');
        assert.deepEqual(JSON.parse(request.body), comment);
        return Response.json(savedComment, { status: 201 });
      case '/api/poeni-na-liniji/rad/8':
        return request.method === 'GET' ? Response.json([]) : Response.json({ id: 21, poeni: 2.5 }, { status: 201 });
      case '/api/poeni-na-liniji/21':
        assert.equal(request.method, 'DELETE');
        return new Response(null, { status: 204 });
      case '/api/rad/8/oceni':
        assert.equal(request.method, 'POST');
        assert.deepEqual(JSON.parse(request.body), { poeni: 10 });
        return Response.json({ id: 8, status: 'OCENJEN', poeni: 10 });
      case '/api/komentar/19':
        assert.equal(request.method, 'DELETE');
        assert.equal(role, 'PROFESOR');
        return new Response(null, { status: 204 });
      default: throw new Error('Unexpected route: ' + url.pathname);
    }
  };
  const exam = new ExamPlatform({ workspace, dataPath: () => root, fetcher });
  assert.equal((await exam.login('profesor@example.com', 'password')).uloga, 'PROFESOR');
  assert.deepEqual(await exam.request('GET', '/zadaci/predmet/4?rokId=1&grupaId=3'), [{ id: 5 }]);
  const archive = path.join(root, 'resenja.zip');
  await exam.download(4, { rokId: 1, ucionicaId: 3, smer: 'si', brojIndeksa: '36', godinaUpisa: '2024' }, archive);
  assert.equal(Buffer.from(unzipSync(await fs.readFile(archive))['src/Main.java']).toString(), '// filtered');
  assert.deepEqual(await exam.request('GET', '/prijave/predmet/4/rok/1'), [{ id: 11 }]);
  assert.deepEqual(await exam.request('POST', '/prijave/predmet/4/rok/1/spisak',
    { emailovi: ['ana@test.rs'] }), [{ id: 11 }]);
  assert.equal(await exam.request('DELETE', '/prijave/delete/11'), null);
  const starterDirectory = await exam.review(5, true);
  assert.throws(() => exam.snapshotForCopy(starterDirectory), /predati rad/);
  const starter = path.join(starterDirectory, 'src', 'Main.java');
  const reviewDirectory = await exam.review(8);
  const work = path.join(reviewDirectory, 'src', 'Main.java');
  assert.throws(() => exam.snapshotForCopy(starterDirectory), /predati rad/);
  assert.equal(Buffer.from(unzipSync(exam.snapshotForCopy(reviewDirectory).bytes)['src/Main.java']).toString(), '// submitted');
  assert.equal(await workspace.readTextFile(starter), '// starter');
  assert.equal(await workspace.readTextFile(work), '// submitted');
  assert.throws(() => exam.assertCanWrite(work), /samo za čitanje/);
  assert.throws(() => exam.assertCanRun(work), /samo za pregled/);
  assert.equal(exam.assertCanRunProgram(work), work);
  await assert.rejects(exam.copyReviewLocally(starterDirectory), /predati rad/);
  const localDirectory = await exam.copyReviewLocally(reviewDirectory);
  const localFile = path.join(localDirectory, 'src', 'Main.java');
  assert.equal(await workspace.readTextFile(localFile), '// submitted');
  await workspace.writeTextFile(exam.assertCanWrite(localFile), '// local changes');
  assert.equal(await workspace.readTextFile(localFile), '// local changes');
  assert.equal(exam.assertCanRun(localFile), localFile);
  await assert.rejects(exam.publish('Lokalna kopija', 3, localDirectory), /ne mogu da se objave/);
  await assert.rejects(exam.publish('Pregledi', 3, path.dirname(reviewDirectory)), /ne mogu da se objave/);
  await assert.rejects(exam.request('PUT', '/rad/8/fajl', { tekst: '// changed' }), /Nepodržan zahtev/);
  assert.deepEqual(await exam.request('POST', '/komentar/rad/8', comment), savedComment);
  assert.deepEqual(await exam.request('GET', '/poeni-na-liniji/rad/8'), []);
  assert.deepEqual(await exam.request('POST', '/poeni-na-liniji/rad/8', { poeni: 2.5 }), { id: 21, poeni: 2.5 });
  assert.deepEqual(await exam.request('POST', '/rad/8/oceni', { poeni: 10 }), { id: 8, status: 'OCENJEN', poeni: 10 });
  assert.equal(await exam.request('DELETE', '/poeni-na-liniji/21'), null);
  assert.equal(await exam.request('DELETE', '/komentar/19'), null);
  assert.equal(await workspace.readTextFile(work), '// submitted');
  exam.closeReview(reviewDirectory);
  assert.throws(() => exam.snapshotForCopy(reviewDirectory), /predati rad/);
  assert.equal(await workspace.readTextFile(exam.assertCanRead(localFile)), '// local changes');
  role = 'STUDENT';
  await exam.login('student@example.com', 'password');
  assert.throws(() => exam.snapshotForCopy(reviewDirectory), /odgovarajuća prijava/);
  assert.throws(() => exam.assertCanRead(localFile), /odgovarajuća prijava/);
  assert.throws(() => exam.assertCanWrite(localFile), /odgovarajuća prijava/);
  assert.throws(() => exam.assertCanRun(localFile), /odgovarajuća prijava/);
  assert.throws(() => exam.assertCanRunProgram(localFile), /odgovarajuća prijava/);
  assert.throws(() => exam.assertCanRunProgram(work), /samo za pregled/);
  await assert.rejects(exam.request('DELETE', '/komentar/19'), /odgovarajuća prijava/);
});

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
      assert.equal(request.headers[revisionHeader], revision);
      const files = request.body.getAll('files');
      const names = request.body.getAll('paths');
      archive = zip(await files[names.indexOf('src/Main.java')].text());
      revision = 'saved';
      if (!network) throw new Error('Odgovor je izgubljen nakon upisa.');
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
  await fs.writeFile(main, '// solution after reconnect', 'utf8');
  network = true;
  assert.equal((await restarted.sync(false)).unchanged, false);
  assert.deepEqual(await restarted.sync(false), { unchanged: true });
  await fs.writeFile(main, '// newer local work', 'utf8');
  const restored = await restarted.prepare(5, true);
  assert.notEqual(restored.directory, directory);
  assert.equal(await fs.readFile(path.join(restored.directory, 'src', 'Main.java'), 'utf8'), '// solution after reconnect');
  assert.equal(await fs.readFile(main, 'utf8'), '// newer local work');
  const secondRestart = await start();
  assert.equal((await secondRestart.prepare(5, false)).directory, restored.directory);
  assert.deepEqual(await secondRestart.sync(true), { rad: { id: 8, status: 'PREDAT' } });
  assert.equal(submitted, true);
  assert.equal(lastUpload, '// solution after reconnect');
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

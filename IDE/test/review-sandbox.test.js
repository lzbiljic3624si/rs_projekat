'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const http = require('node:http');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { zipSync, strToU8 } = require('fflate');
const { ReviewSandbox } = require('../src/main/review-sandbox');

function testSandbox(overrides = {}) {
  const calls = [];
  const events = [];
  const terminals = [];
  const snapshot = { directory: '/submitted', bytes: Buffer.from('normalized submitted bytes') };
  const sandbox = new ReviewSandbox({
    docker: () => '/installed/docker',
    terminal: {
      startProcess(...args) { terminals.push(args); },
      dispose() { terminals.push('stop'); },
    },
    command: async (exe, args, options) => {
      assert.equal(exe, '/installed/docker');
      const command = args.slice(2);
      calls.push({ command, input: options?.input });
      const name = sandbox.current.name;
      if (command[0] === 'info') return 'linux';
      if (command[0] === 'image') return 'sha256:' + 'a'.repeat(64);
      if (command[0] === 'inspect') return JSON.stringify({ [name]: { IPAddress: '172.20.0.2' } });
      return overrides.onCommand?.(command);
    },
    ...overrides.options,
  });
  return { sandbox, calls, events, terminals, snapshot, start: () => sandbox.start(snapshot, 80, 24, (event) => events.push(event)) };
}

test('the review starts in a constrained container and copies only the reviewed submission', async () => {
  const { sandbox, calls, terminals, snapshot, start } = testSandbox();
  await start();
  const { name, proxy } = sandbox.current;
  const network = calls.find(({ command }) => command[0] === 'network').command;
  assert.ok(network.includes('--internal'));
  assert.ok(network.includes('com.docker.network.bridge.gateway_mode_ipv4=isolated'));
  const runs = calls.filter(({ command }) => command[0] === 'run');
  assert.equal(runs.length, 2);
  for (const { command } of runs) {
    for (const flag of ['--read-only', '--cap-drop', 'ALL', 'no-new-privileges', '--pids-limit', '/usr/bin/timeout']) assert.ok(command.includes(flag));
    for (const flag of ['--volume', '-v', '--mount', '--privileged', '--publish']) assert.ok(!command.includes(flag));
  }
  const upload = calls.find(({ input }) => input);
  assert.deepEqual(upload.input, snapshot.bytes);
  assert.deepEqual(upload.command.slice(2, 5), ['--user', '1000:1000', name]);
  assert.equal(calls.some(({ command }) => command.includes(snapshot.directory)), false);
  assert.deepEqual(terminals[0][1].slice(2, 8), ['exec', '-it', '--user', '1000:1000', name, 'bash']);
  await assert.rejects(sandbox.preview('/another', 3000), /otvorite testnu/i);
  await sandbox.stop();
  assert.equal(terminals.at(-1), 'stop');
  assert.deepEqual(calls.slice(-3).map(({ command }) => command), [
    ['rm', '-f', name], ['rm', '-f', proxy], ['network', 'rm', name],
  ]);
  assert.equal(sandbox.current, null);
});

test('failed preparation and closing during startup both release Docker resources', async () => {
  const failed = testSandbox({ onCommand(command) {
    if (command[0] === 'exec' && command[1] === '-i') throw new Error('copy failed');
  } });
  await assert.rejects(failed.start(), /pripremiti izolovanu/);
  assert.equal(failed.terminals.length, 0);
  assert.equal(failed.calls.at(-1).command[1], 'rm');
  let releaseNetwork;
  const waiting = testSandbox({ onCommand(command) {
    if (command[0] === 'network' && command[1] === 'create') return new Promise((resolve) => { releaseNetwork = resolve; });
  } });
  const start = assert.rejects(waiting.start(), /zatvorena/);
  while (!releaseNetwork) await new Promise(setImmediate);
  const stop = waiting.sandbox.stop();
  releaseNetwork();
  await Promise.all([start, stop]);
  assert.deepEqual(waiting.calls.at(-1).command.slice(0, 2), ['network', 'rm']);
  assert.ok(!waiting.calls.some(({ command }) => command[0] === 'run'));
});

test('there is no host terminal fallback when Docker is unavailable', () => {
  const { sandbox, terminals, start } = testSandbox({ options: { docker: () => null } });
  assert.throws(start, /Docker/);
  assert.equal(terminals.length, 0);
  assert.equal(sandbox.current, undefined);
});

test('preview only listens on loopback and closes with the review', async (t) => {
  let origin;
  let destroyed = false;
  const web = http.createServer((_request, response) => response.end('submitted app'));
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  t.after(() => web.close());
  const port = web.address().port;
  const { sandbox, snapshot, start } = testSandbox({ options: { openPreview(url) {
    origin = new URL(url);
    return { isDestroyed: () => destroyed, destroy: () => { destroyed = true; } };
  }, relay(_exe, args) {
    assert.deepEqual(args.slice(-2), ['relay', String(port)]);
    return spawn(process.execPath, [path.join(__dirname, '../review-runtime/network.js'), ...args.slice(-2)]);
  } } });
  await start();
  t.after(() => sandbox.stop());
  await sandbox.preview(snapshot.directory, port);
  assert.equal(origin.hostname, '127.0.0.1');
  assert.equal(await fetch(origin).then((response) => response.text()), 'submitted app');
  await sandbox.stop();
  assert.ok(destroyed);
  await assert.rejects(new Promise((resolve, reject) => {
    const socket = net.connect(Number(origin.port), origin.hostname);
    socket.once('error', reject);
    socket.once('connect', () => { socket.end(); resolve(); });
  }), { code: 'ECONNREFUSED' });
});

test('Linux Docker installs a dependency, runs a submitted web app, and previews its disposable copy',
  { skip: !process.env.RCODE_TEST_REVIEW_DOCKER, timeout: 120_000 }, async (t) => {
    const run = promisify(execFile);
    let origin;
    const sandbox = new ReviewSandbox({
      terminal: { startProcess() {}, dispose() {} },
      openPreview(url) {
        origin = url;
        return { isDestroyed: () => false, destroy() {} };
      },
    });
    t.after(() => sandbox.stop());
    await sandbox.start({ directory: '/review', bytes: zipSync({
      'package.json': strToU8(JSON.stringify({ name: 'review-fixture', version: '1.0.0',
        dependencies: { 'is-number': '7.0.0' }, scripts: { start: 'node server.cjs' } })),
      'server.cjs': strToU8(`require('node:http').createServer((_req, res) => res.end(
        require('is-number')(7) ? 'review-ok' : 'review-failed')).listen(3100, '127.0.0.1');`),
    }) }, 80, 24, () => {});
    const { exe, name, host } = sandbox.current;
    const inside = (...args) => run(exe, ['--host', host, 'exec', '--user', '1000:1000', name, ...args], { timeout: 60_000 });
    assert.equal((await inside('id', '-u')).stdout.trim(), '1000');
    await inside('test', '!', '-e', '/var/run/docker.sock');
    await inside('npm', 'install', '--no-audit', '--no-fund');
    await run(exe, ['--host', host, 'exec', '-d', '--user', '1000:1000', name, 'npm', 'start']);
    await sandbox.preview('/review', 3100);
    const deadline = Date.now() + 10_000;
    let response;
    while (!response && Date.now() < deadline) {
      response = await fetch(origin, { signal: AbortSignal.timeout(1000) }).then((value) => value.text()).catch(() => null);
      if (!response) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.equal(response, 'review-ok');
    await sandbox.stop();
    await assert.rejects(inside('pwd'));
  });

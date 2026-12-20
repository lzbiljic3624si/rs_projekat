'use strict';

const { execFile, spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const net = require('node:net');
const os = require('node:os');
const { findOnPath } = require('./java-toolchain');

const IMAGE = 'rcode-review:1';
const LIFETIME = '4h';
const LOCKDOWN = ['--rm', '--init', '--read-only', '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges', '--ipc', 'private', '--log-driver', 'none'];
const USER = ['--user', '1000:1000'];
const KEEP_ALIVE = ['--entrypoint', '/usr/bin/timeout'];

function execute(executable, args, { input } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(executable, args, { timeout: 30_000, windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { dockerMessage: stderr.trim() }));
      else resolve(stdout.trim());
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

class ReviewSandbox {
  constructor({ terminal, openPreview, command = execute, docker = () => findOnPath('docker'), relay = spawn } = {}) {
    Object.assign(this, { terminal, openPreview, command, docker, relay });
  }

  start(snapshot, cols, rows, send) {
    if (this.current) throw new Error('Zatvorite prethodnu testnu kopiju pre otvaranja nove.');
    const exe = this.docker();
    if (!exe) throw new Error('Za testnu kopiju instalirajte Docker sa Linux kontejnerima i pripremite sliku rcode-review:1.');
    const host = process.platform === 'win32' ? 'npipe:////./pipe/docker_engine' : 'unix:///var/run/docker.sock';
    const name = 'rcode-review-' + randomUUID();
    const state = { exe, host, name, proxy: name + '-registry', directory: snapshot.directory, send, abort: new AbortController() };
    this.current = state;
    state.starting = this.prepare(state, snapshot.bytes, cols, rows);
    return state.starting.catch(async (error) => {
      await this.stop();
      throw error;
    });
  }

  async prepare(state, bytes, cols, rows) {
    const docker = (args, input) => {
      state.abort.signal.throwIfAborted();
      return this.command(state.exe, ['--host', state.host, ...args], { input });
    };
    const stage = async (command, message) => {
      try { return await command(); } catch (error) {
        if (state.abort.signal.aborted) throw new Error('Testna kopija je zatvorena.');
        throw new Error(message + (error.dockerMessage ? ' ' + error.dockerMessage : ''));
      }
    };
    await stage(async () => {
      if (await docker(['info', '--format', '{{.OSType}}']) !== 'linux') throw new Error();
    }, 'Pokrenite lokalni Docker sa Linux kontejnerima.');
    const image = await stage(() => docker(['image', 'inspect', '--format', '{{.Id}}', IMAGE]),
      'Nedostaje slika rcode-review:1. Pripremite je iz foldera IDE/review-runtime.');
    if (!/^sha256:[0-9a-f]{64}$/.test(image)) throw new Error('Docker nije potvrdio identitet slike testnog okruženja.');
    await stage(async () => {
      state.networkCreated = true;
      await docker(['network', 'create', '--driver', 'bridge', '--internal', '--ipv6=false',
        '--opt', 'com.docker.network.bridge.gateway_mode_ipv4=isolated', state.name]);
      state.proxyCreated = true;
      await docker(['run', '-d', ...LOCKDOWN, ...USER, '--pull', 'never', '--name', state.proxy, '--network', state.name,
        '--memory', '128m', '--pids-limit', '32', '--cpus', '0.5', ...KEEP_ALIVE, image, LIFETIME, '/usr/bin/sleep', 'infinity']);
      await docker(['network', 'connect', '--gw-priority', '1', 'bridge', state.proxy]);
      const networks = JSON.parse(await docker(['inspect', '--format', '{{json .NetworkSettings.Networks}}', state.proxy]));
      const ip = networks[state.name]?.IPAddress;
      if (!ip || net.isIP(ip) !== 4) throw new Error('Proxy nije dobio lokalnu adresu.');
      await docker(['exec', '-d', state.proxy, 'node', '/opt/rcode/network.js', 'proxy', ip]);

      const proxy = 'http://rcode-registry:3128';
      state.workerCreated = true;
      // Vremensko ograničenje drži proces drugog UID-a čak i ako aplikacija neočekivano prestane da radi.
      await docker(['run', '-d', ...LOCKDOWN, '--user', '0:0', '--pull', 'never', '--name', state.name, '--network', state.name,
        '--dns', '127.0.0.1', '--add-host', 'rcode-registry:' + ip, '--memory', '3g', '--memory-swap', '3g',
        '--pids-limit', '256', '--cpus', '2', '--tmpfs', '/tmp:rw,nosuid,nodev,size=256m,uid=1000,gid=1000',
        '--tmpfs', '/workspace:rw,exec,nosuid,nodev,size=2g,uid=1000,gid=1000',
        '--workdir', '/workspace', '--env', 'HOME=/tmp', '--env', 'HTTPS_PROXY=' + proxy,
        '--env', 'npm_config_https_proxy=' + proxy, '--env', 'NO_PROXY=localhost,127.0.0.1',
        '--env', 'JAVA_TOOL_OPTIONS=-Dhttps.proxyHost=rcode-registry -Dhttps.proxyPort=3128',
        ...KEEP_ALIVE, image, LIFETIME, '/usr/bin/sleep', 'infinity']);
      await docker(['exec', '-i', ...USER, state.name, 'sh', '-c', 'cat > /tmp/work.zip && unzip -qo /tmp/work.zip -d /workspace && rm /tmp/work.zip'], bytes);
      state.abort.signal.throwIfAborted();
      this.terminal.startProcess(state.exe, ['--host', state.host, 'exec', '-it', ...USER, state.name, 'bash', '--noprofile', '--norc', '-i'],
        os.tmpdir(), cols, rows, (message) => {
          state.send(message);
          if (message.exitCode !== undefined) {
            state.ready = false;
            this.stop().catch(console.error);
          }
        });
      state.ready = true;
    }, 'Nije moguće pripremiti izolovanu testnu kopiju.');
  }

  async preview(directory, port) {
    const state = this.current;
    if (!state?.ready || state.directory !== directory || state.abort.signal.aborted) throw new Error('Prvo otvorite testnu kopiju.');
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('Unesite port od 1 do 65535.');
    if (state.previewStarting) throw new Error('Sačekajte da se pregled aplikacije otvori.');
    state.previewStarting = true;
    try {
      this.closePreview(state);
      const sockets = new Set();
      const server = net.createServer((socket) => {
        sockets.add(socket);
        const child = this.relay(state.exe, ['--host', state.host, 'exec', '-i', ...USER, state.name,
          'node', '/opt/rcode/network.js', 'relay', String(port)], { windowsHide: true });
        socket.once('close', () => { sockets.delete(socket); child.kill(); });
        socket.on('error', () => socket.destroy());
        child.stdin.on('error', () => socket.destroy());
        child.stderr.resume();
        child.on('error', () => socket.destroy());
        child.on('close', () => socket.destroy());
        socket.pipe(child.stdin);
        child.stdout.pipe(socket);
      });
      server.maxConnections = 24;
      state.forward = { server, sockets };
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.once('close', () => reject(new Error('Testna kopija je zatvorena.')));
        server.listen({ port: 0, host: '127.0.0.1', signal: state.abort.signal }, resolve);
      });
      if (state.abort.signal.aborted) throw new Error('Testna kopija je zatvorena.');
      state.preview = this.openPreview('http://127.0.0.1:' + server.address().port, () => {
        if (state.forward?.server === server) this.closePreview(state);
      });
    } catch (error) {
      this.closePreview(state);
      throw error;
    } finally {
      state.previewStarting = false;
    }
  }

  closePreview(state) {
    const { preview, forward } = state;
    state.preview = null;
    state.forward = null;
    if (preview && !preview.isDestroyed()) preview.destroy();
    if (forward) {
      forward.server.close();
      for (const socket of forward.sockets) socket.destroy();
    }
  }

  stop() {
    const state = this.current;
    if (!state) return Promise.resolve();
    if (state.stopping) return state.stopping;
    state.abort.abort();
    this.closePreview(state);
    if (state.ready) {
      state.ready = false;
      this.terminal.dispose();
      state.send({ exitCode: 0 });
    }
    state.stopping = state.starting.catch(() => {}).then(async () => {
      const errors = [];
      for (const args of [state.workerCreated && ['rm', '-f', state.name], state.proxyCreated && ['rm', '-f', state.proxy],
        state.networkCreated && ['network', 'rm', state.name]].filter(Boolean)) {
        try {
          await this.command(state.exe, ['--host', state.host, ...args]);
        } catch (error) {
          if (!/no such|not found/i.test(error.dockerMessage || '')) errors.push(error);
        }
      }
      if (errors.length) throw new Error('Docker nije potvrdio čišćenje testne kopije. Ponovo pokrenite Docker i zatvorite kopiju.');
      if (this.current === state) this.current = null;
    }).finally(() => { state.stopping = null; });
    return state.stopping;
  }
}

module.exports = { ReviewSandbox };

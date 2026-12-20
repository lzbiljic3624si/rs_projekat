'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { stripVTControlCharacters } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { resolveTarget } = require('./run-target');
const { runCommands } = require('./run-commands');
const { stopTree } = require('./process-tree');
const { withLocalTools } = require('./local-tools');

const windows = process.platform === 'win32';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0', '[::]']);

function serverUrl(line) {
  for (const match of stripVTControlCharacters(line).matchAll(/https?:\/\/[^\s"'<>]+/g)) {
    const url = URL.parse(match[0]);
    if (!url || !LOOPBACK.has(url.hostname) || url.username || url.password) continue;
    if (url.hostname === '0.0.0.0') url.hostname = '127.0.0.1';
    if (url.hostname === '[::]') url.hostname = '[::1]';
    return url.href;
  }
  return null;
}

async function openWhenReady(url, signal, openExternal) {
  while (!signal.aborted) {
    let ready = false;
    try {
      const response = await fetch(url, {
        redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
      });
      ready = response.status < 500;
      response.body?.cancel().catch(() => {});
    } catch {
      // Server may announce the URL before it starts accepting requests.
    }
    if (ready && !signal.aborted) return openExternal(url);
    await delay(250, undefined, { signal });
  }
}

class ProgramRunner {
  constructor({ env = withLocalTools(), openExternal } = {}) {
    this.env = env;
    this.openExternal = openExternal;
    this.counter = 0;
    this.current = null;
  }

  run(file, access, onEvent, resolvedTarget) {
    this.stop();
    const runId = `program-${++this.counter}`;
    const state = { file, controller: new AbortController(), child: null, temp: null };
    this.current = state;
    const emit = (event) => onEvent({ runId, ...event });
    const started = Date.now();
    let phase = 'run';
    let result;
    let chars = 0;
    const signal = state.controller.signal;

    const execute = async () => {
      try {
        signal.throwIfAborted();
        const target = resolvedTarget ?? resolveTarget(file, access);
        result = await runCommands(target, {
          env: this.env,
          assertRun: access.assertRun,
          temp: async () => (state.temp = await fs.mkdtemp(path.join(os.tmpdir(), 'rcode-run-'))),
          step: (nextPhase, exe, args, options) => {
            signal.throwIfAborted();
            access.assertRun(target.cwd);
            access.assertRun(file);
            phase = nextPhase;
            const collect = (stream, text) => {
              if (signal.aborted) return;
              chars += text.length;
              if (chars > 1024 * 1024) {
                emit({ type: 'notice', level: 'warning', text: 'Program je ispisao previše teksta i zaustavljen je.' });
                state.controller.abort();
                stopTree(state.child);
              } else {
                emit({ type: 'output', segments: [{ stream, text }] });
              }
            };
            return this.step(state, target.cwd, exe, args, options, phase, emit, collect);
          },
        });
      } catch (error) {
        if (!signal.aborted) emit({ type: 'notice', level: 'error', text: error.message });
      } finally {
        if (this.current === state) this.current = null;
        emit({ type: 'exit', phase, code: result?.code ?? null, signal: result?.signal,
          stopped: signal.aborted, durationMs: Date.now() - started });
        if (state.temp) await fs.rm(state.temp, { recursive: true, force: true }).catch(() => {});
      }
    };
    queueMicrotask(execute);
    return runId;
  }

  step(state, cwd, exe, args, { server, failure, command, capture, windowsVerbatimArguments } = {}, phase, emit, collect) {
    const display = command || [exe, ...args].map((arg) => /\s/.test(arg) ? `"${arg}"` : arg).join(' ');
    emit({ type: 'phase', phase, command: display });
    return new Promise((resolve, reject) => {
      const child = spawn(exe, args, {
        cwd, windowsHide: true, detached: !windows, stdio: ['pipe', 'pipe', 'pipe'], windowsVerbatimArguments,
        env: server ? { ...this.env, BROWSER: 'none' } : this.env,
      });
      state.child = child;
      state.acceptsInput = phase === 'run' && !capture;
      const readiness = new AbortController();
      const signal = AbortSignal.any([state.controller.signal, readiness.signal]);
      let checking = false;
      let output = '';
      for (const stream of ['stdout', 'stderr']) {
        let pending = '';
        child[stream].setEncoding('utf8').on('data', (text) => {
          collect(stream, text);
          if (capture && output.length < 8192) output += text;
          if (!server || checking || signal.aborted || !this.openExternal) return;
          const lines = (pending + text).split(/[\r\n]/);
          pending = lines.pop().slice(-4096);
          const url = lines.map(serverUrl).find(Boolean);
          if (url) {
            checking = true;
            openWhenReady(url, signal, this.openExternal).catch((error) => {
              if (!signal.aborted) emit({ type: 'notice', level: 'error', text: `Pregledač nije otvoren: ${error.message}` });
            });
          }
        });
      }
      child.stdin.on('error', () => {});
      child.once('error', (error) => reject(new Error(`Pokretanje ${path.basename(exe)} nije uspelo (${error.message}). Proverite instalaciju alata.`)));
      child.once('close', (code, exitSignal) => {
        readiness.abort();
        if (state.child === child) state.child = null;
        if (!state.controller.signal.aborted && code !== 0) {
          if (phase === 'compile') emit({ type: 'notice', level: 'error', text: `Kompajliranje nije uspelo (izlazni kod ${code}).` });
          if (failure) emit({ type: 'notice', level: 'error', text: failure });
        }
        resolve({ code, signal: exitSignal, output });
      });
    });
  }

  stop() {
    const state = this.current;
    if (!state || state.controller.signal.aborted) return;
    state.controller.abort();
    stopTree(state.child);
  }

  writeStdin(text) {
    if (this.current?.acceptsInput && this.current.child?.stdin.writable) this.current.child.stdin.write(text);
  }

  closeStdin() {
    if (this.current?.acceptsInput && this.current.child?.stdin.writable) this.current.child.stdin.end();
  }
}

module.exports = { ProgramRunner };

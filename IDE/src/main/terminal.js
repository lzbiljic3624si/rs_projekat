'use strict';

const path = require('node:path');
const { stopTree } = require('./process-tree');

function dimensions(cols, rows) {
  if (![cols, rows].every((size) => Number.isSafeInteger(size) && size >= 2 && size <= 500)) {
    throw new Error('Neispravne dimenzije terminala.');
  }
}

class TerminalSession {
  constructor(spawn = (...args) => require('node-pty').spawn(...args)) {
    this.spawn = spawn;
    this.process = null;
  }

  start(cwd, cols, rows, send) {
    const windows = process.platform === 'win32';
    const shell = windows
      ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      : '/bin/sh';
    this.startProcess(shell, windows ? ['-NoLogo'] : ['-i', '+m'], cwd, cols, rows, send, true);
  }

  startProcess(executable, args, cwd, cols, rows, send, shell = false) {
    if (this.process) return;
    dimensions(cols, rows);
    const child = this.spawn(executable, args, {
      name: 'xterm-256color',
      cwd,
      cols,
      rows,
      env: { ...process.env, TERM: 'xterm-256color' },
    });
    this.process = child;
    this.shell = shell;
    child.onData((data) => {
      if (this.process === child) send({ data });
    });
    child.onExit(({ exitCode }) => {
      if (this.process !== child) return;
      this.process = null;
      send({ exitCode });
    });
  }

  write(data) {
    if (typeof data !== 'string' || data.length > 1024 * 1024) throw new Error('Neispravan unos u terminal.');
    this.process?.write(data);
  }

  resize(cols, rows) {
    dimensions(cols, rows);
    this.process?.resize(cols, rows);
  }

  dispose() {
    const child = this.process;
    this.process = null;
    if (this.shell && child?.pid) return stopTree(child);
    child?.kill();
  }
}

module.exports = { TerminalSession };

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TerminalSession } = require('../src/main/terminal');

test('terminal reuses its shell, forwards I/O and resize, and can reopen after exit', () => {
  const events = [];
  const calls = [];
  let onData;
  let onExit;
  const terminal = new TerminalSession((_file, _args, options) => {
    calls.push(['spawn', options.cwd, options.cols, options.rows]);
    return {
      onData: (callback) => { onData = callback; },
      onExit: (callback) => { onExit = callback; },
      write: (data) => calls.push(['write', data]),
      resize: (cols, rows) => calls.push(['resize', cols, rows]),
      kill: () => calls.push(['kill']),
    };
  });
  const send = (event) => events.push(event);
  terminal.start(__dirname, 80, 24, send);
  terminal.start(__dirname, 80, 24, send);
  terminal.write('echo hello\r');
  terminal.resize(100, 32);
  assert.throws(() => terminal.resize(0, 10), /dimenzije/);
  onData('hello');
  onExit({ exitCode: 0 });
  terminal.start(__dirname, 100, 32, send);
  terminal.dispose();
  assert.deepEqual(calls, [
    ['spawn', __dirname, 80, 24], ['write', 'echo hello\r'], ['resize', 100, 32],
    ['spawn', __dirname, 100, 32], ['kill'],
  ]);
  assert.deepEqual(events, [{ data: 'hello' }, { exitCode: 0 }]);
});

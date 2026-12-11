'use strict';

const path = require('node:path');
const { spawn } = require('node:child_process');
const windows = process.platform === 'win32';

function stopTree(child) {
  if (!child?.pid) return;
  if (windows && child.exitCode === null && child.signalCode === null) {
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    const killer = spawn(taskkill, ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
    killer.on('error', () => child.kill());
    killer.on('exit', (code) => { if (code !== 0) child.kill(); });
  } else if (!windows) {
    try { process.kill(-child.pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') child.kill(); }
  }
}

module.exports = { stopTree };

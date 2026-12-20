'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { resolveTarget } = require('../src/main/run-target');
const { ProgramRunner } = require('../src/main/program-runner');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rcode project '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const access = {
    canInspect: (dir) => dir === root || dir.startsWith(root + path.sep),
    assertProjectFile: (file) => file,
    assertRun: () => {},
  };
  const location = (file) => path.join(root, file);
  const write = (file, content = '') => {
    const target = location(file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  };
  return { root, access, write, location, resolve: (file) => resolveTarget(location(file), access) };
}

test('F5 prepoznaje samostalne fajlove po ekstenziji', (t) => {
  const { resolve } = fixture(t);
  for (const [ext, kind] of Object.entries({
    java: 'java', c: 'native', cpp: 'native', cc: 'native', cxx: 'native', cs: 'dotnet',
    py: 'python', php: 'php', js: 'node', mjs: 'node', cjs: 'node', ts: 'tsx',
    go: 'go', kt: 'kotlin', kts: 'kotlin',
  })) assert.equal(resolve(`main.${ext.toUpperCase()}`).kind, kind);
  assert.throws(() => resolve('main.tsx'), /React ili Angular/);
  assert.throws(() => resolve('main.txt'), /ne podržava/);
});

test('Java testovi koriste Maven ili Gradle wrapper otvorenog projekta', async (t) => {
  const { write, location, access } = fixture(t);
  const windows = process.platform === 'win32';
  write('maven/pom.xml', '<project/>');
  write('maven/src/test/java/XTest.java');
  write('maven/' + (windows ? 'mvnw.cmd' : 'mvnw'), windows ? '@echo %*\r\n@exit /b 0\r\n' : 'printf "%s\\n" "$*"\n');
  write('gradle/build.gradle');
  write('gradle/src/test/java/XTest.java');
  write('gradle/' + (windows ? 'gradlew.bat' : 'gradlew'), windows ? '@echo %*\r\n@exit /b 0\r\n' : 'printf "%s\\n" "$*"\n');
  for (const [kind, args] of [['maven', /-B -o test/], ['gradle', /--no-daemon --console=plain --offline test/]]) {
    const file = location(kind + '/src/test/java/XTest.java');
    const target = resolveTarget(file, access, 'test');
    assert.equal(target.kind, kind);
    const runner = new ProgramRunner();
    const events = [];
    const exit = await new Promise((resolve) => runner.run(file, access, (event) => {
      events.push(event);
      if (event.type === 'exit') resolve(event);
    }, { ...target, offline: true }));
    assert.equal(exit.code, 0, JSON.stringify(events));
    assert.match(events.filter(({ type }) => type === 'output').flatMap(({ segments }) => segments).map(({ text }) => text).join(''), args);
  }
});

test('F5 koristi konfiguraciju projekta kojem pripada fajl', (t) => {
  const { write, location, resolve } = fixture(t);
  write('react/package.json', '{"dependencies":{"react":"*"},"scripts":{"dev":"vite"}}');
  write('react/app/src/View.tsx');
  write('react/app/package.json', '{"scripts":{"start":"node server"}}');
  write('react/app/node_modules/tsx/dist/cli.mjs');
  write('react/app/src/tool.ts');
  assert.equal(resolve('react/app/src/View.tsx').cwd, location('react'));
  assert.equal(resolve('react/app/src/tool.ts').framework, 'React');

  write('angular/package.json', '{"scripts":{"start":"ng serve"}}');
  write('angular/angular.json', '{}');
  write('angular/src/main.ts');
  assert.equal(resolve('angular/src/main.ts').script, 'start');

  write('native/CMakeLists.txt', 'project(Demo)');
  write('native/CMakePresets.json', '{"version":3}');
  write('native/src/CMakeLists.txt', 'add_executable(Demo main.cc)');
  write('native/src/main.cc');
  assert.equal(resolve('native/src/main.cc').cwd, location('native'));
  assert.equal(resolve('native/src/main.cc').presets, true);

  write('dotnet/Demo.csproj');
  write('dotnet/src/Main.cs');
  assert.equal(resolve('dotnet/src/Main.cs').project, location('dotnet/Demo.csproj'));
  write('dotnet/Other.csproj');
  assert.throws(() => resolve('dotnet/src/Main.cs'), /Demo.csproj, Other.csproj|Other.csproj, Demo.csproj/);

  write('go/go.mod');
  write('go/cmd/main.go');
  assert.equal(resolve('go/cmd/main.go').package, true);
  assert.equal(resolve('go/cmd/main.go').cwd, location('go/cmd'));

  const python = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
  write(`python/.venv/${python}`);
  write('python/src/main.py');
  assert.equal(resolve('python/src/main.py').interpreter, location(`python/.venv/${python}`));
});

test('F5 ne traži konfiguraciju izvan dozvoljenog foldera', (t) => {
  const { write, location, access } = fixture(t);
  write('package.json', '{"dependencies":{"react":"*"},"scripts":{"dev":"vite"}}');
  write('sub/file.js');
  const target = resolveTarget(location('sub/file.js'), { ...access, canInspect: (dir) => dir === location('sub') });
  assert.equal(target.kind, 'node');
});

test('F5 imenuje alat koji nedostaje i prijavljuje kraj rada', async (t) => {
  const { location, access } = fixture(t);
  const runner = new ProgramRunner({ env: { PATH: '' } });
  for (const [ext, expected] of [['c', /gcc ili clang.*Instalirajte GCC ili Clang/],
    ['go', /Nedostaje go/], ['php', /Nedostaje php.*PHP CLI/], ['ts', /tsx|Node.js/]]) {
    const events = [];
    await new Promise((resolve) => runner.run(location(`main.${ext}`), access, (event) => {
      events.push(event);
      if (event.type === 'exit') resolve();
    }));
    assert.match(events[0].text, expected);
    assert.equal(events[1].code, null);
  }
});

test('Stop gasi i podređeni proces', { timeout: 15_000 }, async (t) => {
  const { write, location, access } = fixture(t);
  write('parent.cjs', "require('node:child_process').spawn(process.execPath, ['server.cjs'], { stdio: 'inherit' });");
  write('server.cjs', "const server = require('node:http').createServer((_, res) => res.end('ok')); " +
    "server.listen(0, '127.0.0.1', () => console.log(server.address().port));");
  const runner = new ProgramRunner({ env: { ...process.env, PATH: path.dirname(process.execPath) } });
  t.after(() => runner.stop());
  let listen;
  const port = new Promise((resolve) => { listen = resolve; });
  const exit = new Promise((resolve) => runner.run(location('parent.cjs'), access, (event) => {
    if (event.type === 'output') {
      const text = event.segments[0].text.trim();
      if (/^\d+$/.test(text)) listen(Number(text));
    }
    if (event.type === 'exit') resolve(event);
  }));
  const url = 'http://127.0.0.1:' + await port;
  assert.equal(await (await fetch(url)).text(), 'ok');
  runner.stop();
  assert.equal((await exit).stopped, true);
  await assert.rejects(fetch(url, { signal: AbortSignal.timeout(1000) }));
});

test('F5 koristi ugrađeni tsx za samostalan TypeScript fajl', { timeout: 15_000 }, async (t) => {
  const { write, location, access } = fixture(t);
  write('tool.ts', 'const value: number = 42;\nconsole.log(value);');
  const runner = new ProgramRunner();
  t.after(() => runner.stop());
  const output = [];
  const exit = await new Promise((resolve) => runner.run(location('tool.ts'), access, (event) => {
    if (event.type === 'output') output.push(...event.segments.map(({ text }) => text));
    if (event.type === 'exit') resolve(event);
  }));
  assert.equal(exit.code, 0, output.join(''));
  assert.equal(output.join('').trim(), '42');
});

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { ProjectLanguageServers, languageFor, serverCommand } = require('../src/main/project-language-servers');

test('jezički server se bira po jeziku i projektu', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rcode-lsp-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = (name) => path.join(root, name);
  const cases = [['Demo.cpp', 'clangd', 'cpp'], ['test.py', 'pyright', 'python'], ['main.go', 'gopls', 'go'],
    ['index.php', 'intelephense', 'php'], ['Foo.cs', 'roslyn', 'csharp'], ['script.kts', 'kotlin', 'kotlin'],
    ['app.jsx', 'typescript', 'javascriptreact'], ['App.tsx', 'typescript', 'typescriptreact']];
  for (const [name, server, language] of cases) assert.deepEqual(languageFor(file(name), root), [server, language]);
  assert.equal(languageFor(file('src/app.html'), root), undefined);
  await fs.writeFile(file('angular.json'), '{}');
  assert.deepEqual(languageFor(file('src/app.html'), root), ['angular', 'html']);
  assert.throws(() => serverCommand('pyright', root, { PATH: '' }), /pyright-langserver.*npm install -g pyright/);
});

test('clangd nudi član tipa iz nesačuvanog C++ teksta i šalje dijagnostiku', { timeout: 20_000 }, async (t) => {
  try { serverCommand('clangd', os.tmpdir()); } catch { return t.skip('clangd nije instaliran'); }
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rcode C++ '));
  const server = new ProjectLanguageServers();
  t.after(async () => {
    server.dispose();
    await fs.rm(root, { recursive: true, force: true, maxRetries: 4 });
  });
  const file = path.join(root, 'main.cpp');
  await fs.writeFile(file, 'int main() {}\n');
  const version = 1;
  const open = { file, version, text: 'struct Box { int specialMember; };\nint main() { Box box; box. }\n' };
  let publish;
  const diagnosed = new Promise((resolve) => { publish = resolve; });
  const report = (event) => { if (event.version === 2 && event.diagnostics.length) publish(event); };
  const items = await server.feature(root, file, [open], 'completion', { line: 1, character: 26 }, report);
  assert.ok(items.items.some((item) => item.label.includes('specialMember')), JSON.stringify(items));
  const changed = { file, version: 2, text: 'int main() { return undefined_symbol; }\n' };
  await server.feature(root, file, [changed], 'sync', null, report);
  const event = await diagnosed;
  assert.equal(event.file, file);
  assert.ok(event.diagnostics.some((diag) => /undefined_symbol/.test(diag.message)));
});

test('ugrađeni jezički serveri dopunjuju članove iz drugih fajlova', { timeout: 40_000 }, async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rcode lsp packages '));
  const server = new ProjectLanguageServers();
  t.after(async () => {
    server.dispose();
    await fs.rm(root, { recursive: true, force: true, maxRetries: 4 });
  });
  const cases = [
    ['main.py', 'types_for_test.py', 'class Box:\n    onlyFromModule = 1\n',
      'from types_for_test import Box\nbox = Box()\nbox.', 4],
    ['main.tsx', 'types-for-test.ts', 'export class Box { onlyFromModule = 1; }\n',
      'import { Box } from "./types-for-test";\nconst box = new Box();\nbox.', 4],
    ['main.php', 'TypesForTest.php', '<?php class TypesForTest { public int $onlyFromModule = 1; }',
      '<?php\n$box = new TypesForTest();\n$box->', 6],
  ];
  for (const [name, other, dependency, text, character] of cases) {
    const file = path.join(root, name);
    await fs.writeFile(path.join(root, other), dependency);
    await fs.writeFile(file, text);
    let names = [];
    for (const until = Date.now() + 8000; Date.now() < until;) {
      const result = await server.feature(root, file, [{ file, text, version: 1 }], 'completion', { line: 2, character }, () => {});
      const entries = Array.isArray(result) ? result : result?.items || [];
      names = entries.map((item) => item.label.replace(/^\$/, ''));
      if (names.includes('onlyFromModule')) break;
      await delay(200);
    }
    assert.ok(names.includes('onlyFromModule'), name + ': ' + names.slice(0, 20).join(', '));
  }
});

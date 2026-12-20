'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { JavaLanguageServer } = require('../src/main/java-language-server');
const { JavaToolchain } = require('../src/main/java-toolchain');

test('JDT LS resolves Java inheritance across files and sees unsaved edits',
  { skip: !process.env.RCODE_TEST_JDTLS, timeout: 90_000 }, async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'rcode-language-test-'));
    const server = new JavaLanguageServer({ toolchain: new JavaToolchain() });
    t.after(async () => {
      server.dispose();
      await fs.rm(root, { recursive: true, force: true, maxRetries: 4 });
    });
    const src = path.join(root, 'src', 'example');
    await fs.mkdir(src, { recursive: true });
    const parent = path.join(src, 'Parent.java');
    const child = path.join(src, 'Child.java');
    await fs.writeFile(parent, 'package example; public class Parent<T> { protected T inherited(T value) { return value; } }');
    const saved = 'package example;\nclass Child extends Parent<String> {\n  void test() { this.inherited("value"); }\n}\n';
    await fs.writeFile(child, saved);
    const feature = (method, text, line, character, options) =>
      server.feature(root, false, [{ file: child, text }], child, method, { line, character }, options);
    const position = saved.split('\n')[2].indexOf('inherited');
    const unsaved = saved.replace('inherited("value");', 'inh');
    const completion = await feature('completion', unsaved, 2, position + 3);
    const items = completion.items || completion;
    assert.ok(items.some((item) => item.label.includes('inherited')), JSON.stringify(items.slice(0, 12)));
    const definition = await feature('definition', saved, 2, position + 1);
    assert.equal((definition[0] || definition).uri, pathToFileURL(parent).href);
    const hover = await feature('hover', saved, 2, position + 1);
    assert.match(JSON.stringify(hover.contents), /String.*inherited|inherited.*String/);
    const signature = await feature('signatureHelp', saved, 2, position + 'inherited("value"'.length);
    assert.match(signature.signatures[0].label, /inherited/);
    const hierarchy = await feature('typeHierarchy', saved, 1, 'class Ch'.length);
    assert.ok(hierarchy.parents.some(({ name }) => name.includes('Parent')));
    const unimported = saved.replace('this.inherited("value");', 'ArrayLis');
    const imports = await feature('completion', unimported, 2, unimported.split('\n')[2].indexOf('ArrayLis') + 'ArrayLis'.length);
    assert.ok((imports.items || imports).some((item) => item.label.includes('ArrayList') &&
        item.additionalTextEdits?.some(({ newText }) => newText.includes('import java.util.ArrayList;'))));
    const library = await feature('definition', saved, 1, saved.split('\n')[1].indexOf('String') + 1);
    const [location] = Array.isArray(library) ? library : [library];
    assert.ok(location.uri.startsWith('jdt://contents/'));
    assert.match(await server.classFile(root, location.uri), /class String\b/);
    const formatting = await feature('formatting', saved, 0, 0, { tabSize: 4, insertSpaces: true });
    assert.ok(formatting.some(({ newText }) => newText.includes('    ')));
    const rename = await feature('rename', saved, 2, position + 1, { newName: 'renamedMethod' });
    assert.match(JSON.stringify(rename), /renamedMethod/);
    assert.match(JSON.stringify(rename), /Parent\.java/);
    assert.match(JSON.stringify(rename), /Child\.java/);
    const missingImport = saved.replace('this.inherited("value");', 'List<String> list;');
    const listColumn = missingImport.split('\n')[2].indexOf('List');
    await feature('sync', missingImport, 2, listColumn);
    let fixes = [];
    for (let attempt = 0; attempt < 15 && !fixes.some((fix) => fix.edit); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      fixes = await feature('quickFix', missingImport, 2, listColumn) || [];
    }
    assert.ok(fixes.some((fix) => JSON.stringify(fix.edit)?.includes('import java.util.List')), JSON.stringify(fixes));
  });

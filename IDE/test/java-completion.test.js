'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { completeJava } = require('../src/renderer/js/editor/java-completion');

function complete(marked) {
  const offset = marked.indexOf('¦');
  return completeJava(marked.replace('¦', ''), offset);
}

test('Java members are suggested after a dot and preserve existing parentheses', () => {
  const print = complete('class Main { void run() { System.out.prin¦tln("Zdravo"); } }')
    .find(({ label }) => label === 'println');
  assert.equal(print.insertText, 'println');
  assert.equal(print.end - print.start, 'println'.length);
  assert.equal(complete('System.out.prin¦').find(({ label }) => label === 'println').insertText, 'println(${1:value})$0');
  assert.deepEqual(complete('class Main { void run(String text) { text.len¦ } }').map(({ label }) => label), ['length']);
  assert.deepEqual(complete('class Main { void run(int[] niz) { niz.len¦ } }').map(({ label }) => label), ['length']);
  assert.deepEqual(complete('class Main { void run() { nedeklarisan.len¦ } }'), []);
});

test('suggestions include in-scope symbols, Java types and snippets', () => {
  const symbols = complete('class Main { void run(int broj) { { int brojac = 1; } bro¦ } }')
    .map(({ label }) => label);
  assert.deepEqual(symbols, ['broj']);
  assert.equal(complete('class Main { void run() { poz¦ } void pozdravi() {} }')[0].insertText, 'pozdravi()$0');
  assert.equal(complete('class Main { void run() { sou¦ } }')[0].insertText, 'System.out.println($1);$0');
  assert.equal(complete('class Main { ArrayL¦ x; }')[0].insertText, 'java.util.ArrayList');
  assert.equal(complete('import java.util.*; class Main { ArrayL¦ x; }')[0].insertText, 'ArrayList');
});

test('Java suggestions are suppressed inside comments and strings', () => {
  for (const source of ['/* sout¦ */', '// sout¦', '"sout¦"', '"sout¦', '""" \nsout¦\n"""']) {
    assert.deepEqual(complete(source), []);
  }
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const window = {};
const context = vm.createContext({ window, console, URLSearchParams, setTimeout, clearTimeout });
for (const file of ['core/util.js', 'core/emitter.js', 'editor/documents.js', 'ui/exam.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/renderer/js', file), 'utf8'), context);
}
const VK = window.RCode;
VK.platform = 'win32';

const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const period = (id, from, to) => ({ id, datumPocetka: from === null ? null : day(from), datumKraja: to === null ? null : day(to) });
const registration = (rokId) => ({ predmet: { id: rokId * 10 }, rok: { id: rokId } });

async function choose(periods, registrations = [], choice = {}, uloga = 'STUDENT') {
  const responses = {
    '/rokovi': periods, '/prijave/moje': registrations, '/predaje-predmet/moji': [{ predmet: { id: 7 } }],
  };
  const view = Object.assign(Object.create(VK.ExamView.prototype), {
    account: { uloga }, choice, render() {}, loadSchedule() {}, loadTeacherReview() {},
    get: async (route) => responses[route] || [],
  });
  await view.loadHome();
  return { predmetId: view.choice.predmetId, rokId: view.choice.rokId };
}

test('aktivan rok se bira automatski', async () => {
  const past = period(1, -60, -30);
  const current = period(2, -5, 5);
  const undated = period(3, null, null);
  assert.equal((await choose([past, undated, current])).rokId, 2);
  assert.equal((await choose([past, undated])).rokId, undefined);
  assert.deepEqual(await choose([past, current], [], {}, 'PROFESOR'), { predmetId: 7, rokId: 2 });
  assert.equal((await choose([past, current], [], { predmetId: 7, rokId: 1 }, 'PROFESOR')).rokId, 1, 'ručni izbor ostaje');
});

test('prijava iz aktivnog roka ima prednost', async () => {
  const past = period(1, -60, -30);
  const current = period(2, -5, 5);
  const newer = period(3, -2, 5);
  assert.deepEqual(await choose([past, current, newer], [registration(1), registration(2)]), { predmetId: 20, rokId: 2 });
  assert.deepEqual(await choose([past, current], [registration(1)]), { predmetId: undefined, rokId: 2 });
  assert.deepEqual(await choose([past], [registration(1)]), { predmetId: 10, rokId: 1 });
});

test('profesor bez izabranog roka vidi zadatke, termine i grupe iz svih rokova', async () => {
  const term = (id, rokId, datum) => ({ id, datum, rok: { id: rokId } });
  const responses = {
    '/rokovi': [period(1, -60, -30), period(2, -5, 5), period(3, null, null)],
    '/predaje-predmet/moji': [{ predmet: { id: 7 } }],
    '/termini?predmetId=7&rokId=1': [term(10, 1, '2026-01-10')],
    '/termini?predmetId=7&rokId=2': [term(20, 2, '2026-12-20')],
    '/grupe?terminId=10': [{ id: 100 }],
    '/grupe?terminId=20': [{ id: 200 }],
    '/zadaci/predmet/7?rokId=1&': [{ id: 1000 }],
    '/zadaci/predmet/7?rokId=2&': [{ id: 2000 }],
    '/rad/predmet/7?': [{ id: 5, status: 'PREDAT' }, { id: 6, status: 'PREUZET' }],
  };
  const view = Object.assign(Object.create(VK.ExamView.prototype), {
    account: { uloga: 'PROFESOR' }, choice: { predmetId: 7 }, filters: {}, render() {},
    get: async (route) => structuredClone(responses[route] || []),
  });
  await view.loadHome();
  const ids = (items) => [...items].map(({ id }) => id);
  assert.equal(view.choice.rokId, undefined, 'osvežavanje ne menja izbor „Svi rokovi“');
  assert.deepEqual(ids(view.terms), [20, 10]);
  assert.deepEqual(ids(view.groups), [200, 100]);
  assert.deepEqual(ids(view.assignments), [2000, 1000]);
  assert.deepEqual(ids(view.results), [5]);
  view.choice.rokId = 1;
  await view.loadSchedule();
  assert.deepEqual(ids(view.terms), [10]);
});

test('promena foldera zatvara stare tabove i čuva nesačuvane', () => {
  const doc = (file, dirty = false) => ({
    path: file, name: VK.basename(file) || 'Bez-imena', savedVersionId: 1, contentListener: { dispose() {} },
    model: { isDisposed: () => false, getAlternativeVersionId: () => (dirty ? 2 : 1), dispose() {} },
  });
  const documents = new VK.Documents({ editor: { setModel() {}, saveViewState() {}, focus() {} } });
  const old = doc('C:\\stari\\Main.java');
  const sibling = doc('C:\\novi-2\\Main.java');
  const kept = doc('c:\\NOVI\\src\\Main.java');
  const dirty = doc('C:\\stari\\Izmenjen.java', true);
  const untitled = doc(null);
  documents.docs = [old, sibling, kept, dirty, untitled];
  documents.active = old;
  assert.deepEqual([...documents.closeOutside('C:\\novi')], [dirty]);
  assert.deepEqual([...documents.docs], [kept, dirty]);
});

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

test('profesor neposredno filtrira radove po smeru, broju indeksa i godini upisa', async () => {
  class Element extends EventTarget {
    children = [];
    append(child) { this.children.push(child); }
    replaceChildren(...children) { this.children = children; }
    setAttribute(key, value) { this[key] = value; }
  }
  context.Node = Element;
  context.document = { createElement: () => new Element() };
  const task = { id: 7, grupa: { naziv: 'G1', termin: {} } };
  const students = [
    { id: 1, smer: 'SI', brIndeksa: '36/2024', godUpisa: 2024 },
    { id: 2, smer: 'RN', brIndeksa: '36/2024', godUpisa: 2024 },
    { id: 3, smer: 'SI', brIndeksa: '29/2024', godUpisa: 2024 },
    { id: 4, smer: 'SI', brIndeksa: '36/2023', godUpisa: 2023 },
  ];
  const view = Object.assign(Object.create(VK.ExamView.prototype), {
    choice: { predmetId: 7, rokId: 2 }, filters: { ucionicaId: 3 }, studentSearch: {},
    assignments: [task], results: students.map((student) => ({ student, zadatak: task })),
    workRow: ({ student }) => Object.assign(new Element(), { studentId: student.id }),
    run: (action) => action(),
    api: { examDownload: async (_, filters) => { view.downloadFilters = filters; } },
  });
  const [section] = view.teacherTools();
  const [, grid, works] = section.children;
  assert.equal(section.children.length, 3);
  const [, smer, broj, godina] = grid.children.map((field) => field.children[1]);
  const ids = () => works.children.at(-1).children.map(({ studentId }) => studentId).filter(Boolean);
  const type = (input, value) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  type(smer, ' si ');
  assert.deepEqual(ids(), [1, 3, 4]);
  type(broj, '36');
  assert.deepEqual(ids(), [1, 4]);
  type(godina, '2024');
  assert.deepEqual(ids(), [1]);
  works.children[0].dispatchEvent(new Event('click'));
  assert.deepEqual({ ...view.downloadFilters }, {
    rokId: 2, ucionicaId: 3, smer: 'si', brojIndeksa: '36', godinaUpisa: '2024',
  });
  type(broj, '2024');
  assert.deepEqual(ids(), []);
  assert.equal(works.children.length, 1);
  type(broj, '');
  assert.deepEqual(ids(), [1, 3]);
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

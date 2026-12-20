'use strict';

const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { Readable } = require('node:stream');
const { zipSync, strToU8 } = require('fflate');

const credentials = { email: 'ana.jovanovic@example.test', password: 'rcode-demo' };
const profile = { ime: 'Ana', prezime: 'Jovanović', brIndeksa: '42/2024', godUpisa: 2024, email: credentials.email };
const predmet = { id: 1, naziv: 'Razvoj softvera' };
const rok = { id: 2, naziv: 'Probni test', skolskaGodina: '2026/27' };
const termin = { id: 3, predmet, rok, datum: '2026-12-15', vremePocetka: '10:00', ucionica: { naziv: 'Demo učionica' } };
const groups = [{ id: 4, naziv: 'Grupa A', termin }, { id: 5, naziv: 'Grupa B', termin }];
const routes = new Map([
  ['/api/studenti/me', profile],
  ['/api/predmet/all', [predmet]],
  ['/api/rokovi', [rok]],
  ['/api/prijave/moje', [{ grupa: groups[0] }]],
  ['/api/termini?predmetId=1&rokId=2', [termin]],
  ['/api/grupe?terminId=3', groups],
]);

async function start(durationMs = 15 * 60_000) {
  const token = randomUUID();
  const radovi = new Map();
  const server = createServer(async (request, response) => {
    const send = (status, value) => response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    if (request.method === 'POST' && request.url === '/api/auth/login') {
      try {
        let body = '';
        for await (const chunk of request.setEncoding('utf8')) {
          body += chunk;
          if (body.length > 1024) return send(413, { message: 'Zahtev je prevelik.' });
        }
        const login = JSON.parse(body);
        if (login?.email === credentials.email && login.lozinka === credentials.password) {
          return send(200, { token, uloga: 'STUDENT' });
        }
      } catch {
        return send(400, { message: 'Neispravan zahtev za prijavu.' });
      }
      return send(401, { message: 'Pogrešna e-pošta ili lozinka demo naloga.' });
    }
    if (request.headers.authorization !== `Bearer ${token}`) return send(401, { message: 'Prvo se prijavite.' });
    if (request.method === 'GET' && routes.has(request.url)) return send(200, routes.get(request.url));
    const { method, url } = request;
    const task = (id) => ({ id, naziv: 'Demo zadatak', grupa: groups.find((group) => group.id === id) });
    if (method === 'GET' && url === '/api/rad/moj') return send(200, [...radovi.values()].map(({ rad }) => rad));
    const groupMatch = url.match(/^\/api\/(prijave|zadaci)\/grupa\/([45])$/);
    if (groupMatch) {
      const [, resource, group] = groupMatch;
      if (resource === 'prijave' && method === 'POST') return send(200, Number(group));
      if (resource === 'zadaci' && method === 'GET') return send(200, task(Number(group)));
    }
    const radMatch = url.match(/^\/api\/rad\/([45])(?:\/(zapocni|radna-kopija|predaj|download))?$/);
    if (!radMatch) return send(404, { message: 'Ova akcija nije dostupna u demo režimu.' });
    const id = Number(radMatch[1]);
    const akcija = radMatch[2];
    let radna = radovi.get(id);
    if (method === 'POST' && akcija === 'zapocni') {
      if (radna?.rad.status === 'PREDAT') return send(409, { message: 'Rad je već predat.' });
      if (!radna) {
        const rad = { id, zadatak: task(id), student: { ...profile, id: 1 }, status: 'PREUZET' };
        radna = { rad, revizija: '0', archive: zipSync({ 'Main.java': strToU8('class Main {\n  public static void main(String[] args) {\n    // TODO: rešite probni zadatak\n  }\n}\n') }), kraj: Date.now() + durationMs };
        radovi.set(id, radna);
      }
      return send(200, { rad: radna.rad, vremeServera: new Date(), krajTermina: new Date(radna.kraj), krajPredaje: new Date(radna.kraj + 300_000) });
    }
    if (!radna) return send(404, { message: 'Rad nije pronađen.' });
    if (method === 'GET' && !akcija) return send(200, radna.rad);
    if (method === 'GET' && ['radna-kopija', 'download'].includes(akcija)) {
      return response.writeHead(200, { 'Content-Type': 'application/zip', 'X-Radna-Revizija': radna.revizija }).end(radna.archive);
    }
    const predaja = method === 'POST' && akcija === 'predaj';
    if (predaja || (method === 'PUT' && akcija === 'radna-kopija')) {
      if (radna.rad.status === 'PREDAT' || request.headers['x-radna-revizija'] !== radna.revizija) {
        return send(409, { message: 'Rad je predat ili postoji novija kopija.' });
      }
      try {
        if (Number(request.headers['content-length']) > 12 * 1024 * 1024) return send(413, { message: 'Projekat je prevelik.' });
        const body = await new Response(Readable.toWeb(request), { headers: { 'Content-Type': request.headers['content-type'] } }).formData();
        const paths = body.getAll('paths');
        const entries = await Promise.all(body.getAll('files').map(async (file, index) => [paths[index], new Uint8Array(await file.arrayBuffer())]));
        radna.archive = zipSync(Object.fromEntries(entries));
      } catch {
        return send(400, { message: 'Neispravni fajlovi rada.' });
      }
      if (predaja) {
        radna.rad.status = 'PREDAT';
        radna.rad.vremePredaje = new Date();
        radna.rad.revizijaPredaje = randomUUID();
        return send(200, radna.rad);
      }
      radna.revizija = randomUUID();
      return response.writeHead(204, { 'X-Radna-Revizija': radna.revizija }).end();
    }
    return send(404, { message: 'Ova akcija nije dostupna u demo režimu.' });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  server.unref();
  return `http://127.0.0.1:${server.address().port}`;
}

module.exports = { credentials, start };

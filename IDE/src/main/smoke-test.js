/**
 * ============================================================================
 *  smoke-test.js — "dimni test": brza provera da li CELA aplikacija radi
 * ============================================================================
 *
 *  Pokretanje:   npm run smoke      (= electron . --smoke)
 *
 *  Aplikacija se pokrene normalno, renderer odradi niz provera (Monaco,
 *  Vim, preload API, IPC, javac, pokretanje Java programa...) i pošalje
 *  izveštaj main procesu, koji ga ispiše u terminal i ugasi aplikaciju sa
 *  izlaznim kodom 0 (sve OK) ili 1 (nešto ne radi).
 *
 *  ZAŠTO? Pre časa je dovoljno da na računaru u laboratoriji pokrenete
 *  "npm run smoke" i za par sekundi vidite TAČNO koji deo ne radi —
 *  umesto da to otkrijete pred studentima.
 *
 *  Main proces dodatno "osluškuje" konzolu renderera: tako se u izveštaju
 *  vide i greške koje nijedna provera nije predvidela (npr. CSP blokada).
 */
'use strict';

const LEVELS = ['debug', 'info', 'warning', 'error'];
const LABELS = { ok: '[ OK ]', warn: '[UPOZ]', fail: '[GREŠ]' };

function attachSmokeTest({ app, ipcMain, win, timeoutMs = 60_000, log = console.log }) {
  const consoleMessages = [];
  let finished = false;

  // Electron 35+ šalje detalje u prvom argumentu ({ level, message }); stari potpis
  // (event, level, message) i dalje podržavamo, za svaki slučaj.
  win.webContents.on('console-message', (details, legacyLevel, legacyMessage) => {
    const level = details && typeof details.level === 'string' ? details.level : LEVELS[legacyLevel] || 'info';
    const message = details && details.message !== undefined ? details.message : legacyMessage;
    if (level === 'warning' || level === 'error') consoleMessages.push({ level, message: String(message) });
  });
  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    consoleMessages.push({ level: 'error', message: `Preload skripta je pala (${preloadPath}): ${error && error.message}` });
  });
  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    finish({ fatal: `Stranica nije učitana: ${description} (${code}) ${url}` });
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    finish({ fatal: `Renderer proces je pao: ${details && details.reason}` });
  });

  const timer = setTimeout(
    () => finish({ fatal: `Renderer nije poslao izveštaj za ${timeoutMs / 1000} s (da li su se Monaco i preload učitali?)` }),
    timeoutMs,
  );

  ipcMain.once('smoke:report', (_event, report) => finish({ report }));

  function finish({ report, fatal }) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    const { text, failed } = formatReport({ report, fatal, consoleMessages });
    log(text);
    // Mala pauza da se ispis "isprazni" pre gašenja procesa.
    setTimeout(() => app.exit(failed ? 1 : 0), 200);
  }
}

/** Pretvara izveštaj u tekst za terminal. Izvezeno radi testiranja. */
function formatReport({ report, fatal, consoleMessages = [] }) {
  const checks = (report && report.checks) || [];
  const out = ['', '=== VimKod — provera okruženja (smoke test) ==='];
  for (const c of checks) out.push(`  ${LABELS[c.status] || c.status} ${c.name}${c.detail ? ' — ' + c.detail : ''}`);
  if (fatal) out.push(`  ${LABELS.fail} ${fatal}`);
  if (consoleMessages.length) {
    out.push('', `Poruke iz konzole renderera (${consoleMessages.length}):`);
    for (const m of consoleMessages.slice(0, 20)) out.push(`  [${m.level}] ${m.message.slice(0, 300)}`);
  }
  const failed = !!fatal || checks.some((c) => c.status === 'fail');
  const warned = checks.some((c) => c.status === 'warn') || consoleMessages.some((m) => m.level === 'error');
  out.push('', failed ? 'REZULTAT: NEUSPEH — pogledajte stavke označene sa [GREŠ]' : warned ? 'REZULTAT: OK, uz upozorenja' : 'REZULTAT: OK', '');
  return { text: out.join('\n'), failed };
}

module.exports = { attachSmokeTest, formatReport };

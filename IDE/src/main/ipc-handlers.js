/**
 * ============================================================================
 *  ipc-handlers.js — "API server" main procesa za renderer
 * ============================================================================
 *
 *  IPC (Inter-Process Communication) je jedini način da renderer (stranica)
 *  zatraži nešto od main procesa. Ovde su sve tri varijante iz Electron
 *  dokumentacije:
 *
 *   1) ZAHTEV -> ODGOVOR   renderer: ipcRenderer.invoke('kanal', ...)
 *                          main:     ipcMain.handle('kanal', async (...) => rezultat)
 *      npr. čitanje fajla, dijalozi, javac provera
 *
 *   2) JEDNOSMERNO R -> M  renderer: ipcRenderer.send('kanal', ...)
 *                          main:     ipcMain.on('kanal', ...)
 *      npr. Stop, tekst za stdin, "imam nesačuvane izmene"
 *
 *   3) JEDNOSMERNO M -> R  main:     webContents.send('kanal', ...)
 *                          renderer: ipcRenderer.on('kanal', ...) (preko preload-a)
 *      npr. izlaz programa koji radi, komande iz menija
 *
 *  Zavisnosti (ipcMain, dialog...) se prosleđuju kao parametri — tako modul
 *  ne mora da zna odakle dolaze, a u testovima možemo da podmetnemo lažne
 *  (dependency injection).
 */
'use strict';

const path = require('node:path');
const { realpathSync } = require('node:fs');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { initialIdentity } = require('./exam-platform');
const { SOURCE_EXTENSIONS, resolveTarget } = require('./run-target');
const { fileFromUri } = require('./project-language-servers');
const fs = require('node:fs/promises');
const { detectPackage, findSourceRoot } = require('./java-toolchain');

/**
 * Da li poruka dolazi iz NAŠE stranice? Aplikacija učitava samo lokalni
 * index.html (file://) i blokira navigaciju, pa je ovo dodatni sloj zaštite
 * ako bi neka strana stranica ikada bila učitana.
 */
function isTrustedSender(event) {
  const url = event && event.senderFrame && event.senderFrame.url;
  return typeof url === 'string' && url.startsWith('file:');
}

/**
 * @param {object} deps
 * @param {Electron.IpcMain} deps.ipcMain
 * @param {Electron.Dialog} deps.dialog
 * @param {() => Electron.BrowserWindow|null} deps.getWindow
 * @param {import('./workspace').Workspace} deps.workspace
 * @param {import('./java-toolchain').JavaToolchain} deps.toolchain
 * @param {object} deps.appInfo                     statične informacije o aplikaciji
 * @param {(dirty: boolean) => void} deps.onDirtyChanged
 * @param {(enabled: boolean) => void} deps.onVimStateChanged
 */
function registerIpcHandlers(deps) {
  const { ipcMain, dialog, getWindow, workspace, toolchain, programs, exam, terminal, reviewSandbox, javaLanguage, projectLanguages, rendererFile,
    appInfo, onDirtyChanged, onVimStateChanged } = deps;
  // Poslednji folder iz dijaloga. Od Electron 43 dijalog bez defaultPath otvara
  // "Downloads", pa sami pamtimo gde je korisnik bio.
  let lastDirectory = appInfo.examplesDir;
  let terminalDirectory;
  let stoppingTerminal;
  let examDeadline;
  let activeRun;

  function stopTerminal() {
    if (stoppingTerminal || !terminalDirectory) return stoppingTerminal;
    terminalDirectory = null;
    stoppingTerminal = Promise.resolve(terminal.dispose()).finally(() => {
      stoppingTerminal = null;
      const contents = getWindow()?.webContents;
      if (contents && !contents.isDestroyed()) contents.send('terminal:event', { exitCode: 0 });
    });
    return stoppingTerminal;
  }
  function stopExamProcesses(work) {
    if (activeRun && exam.contains(work.directory, activeRun.file)) activeRun.runner.stop();
    if (stoppingTerminal || (terminalDirectory && exam.contains(work.directory, terminalDirectory))) return stopTerminal();
  }

  const assertRun = (file) => exam.assertCanRun(workspace.assertAllowed(file));
  const assertProjectFile = (file) => {
    assertRun(file);
    assertRun(realpathSync(file));
    return file;
  };

  /** ipcMain.handle sa proverom pošiljaoca. Bačena greška stiže u renderer kao odbijen Promise. */
  const handle = (channel, fn, trusted = isTrustedSender) =>
    ipcMain.handle(channel, async (event, ...args) => {
      if (!trusted(event)) throw new Error(`IPC poziv '${channel}' iz nepoznatog izvora je odbijen.`);
      return fn(...args);
    });
  /** ipcMain.on sa proverom pošiljaoca (za jednosmerne poruke). */
  const on = (channel, fn) =>
    ipcMain.on(channel, (event, ...args) => {
      if (isTrustedSender(event)) fn(...args);
    });

  // ---- Informacije o aplikaciji -------------------------------------------------
  handle('app:get-info', () => appInfo);

  // ---- Dijalozi (korisnik bira — tek tada main proces DOZVOLJAVA putanju) --------
  handle('dialog:open-folder', async () => {
    const result = await dialog.showOpenDialog(getWindow(), {
      title: 'Otvori folder',
      defaultPath: lastDirectory,
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const dir = exam.assertCanRead(result.filePaths[0]);
    workspace.allowDirectory(dir);
    lastDirectory = dir;
    return { path: dir, name: path.basename(dir) || dir };
  });

  handle('dialog:open-file', async () => {
    const result = await dialog.showOpenDialog(getWindow(), {
      title: 'Otvori fajl',
      defaultPath: lastDirectory,
      properties: ['openFile'],
      filters: [
        { name: 'Izvorni fajlovi', extensions: SOURCE_EXTENSIONS },
        { name: 'Svi fajlovi', extensions: ['*'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const file = exam.assertCanRead(result.filePaths[0]);
    workspace.allowFile(file);
    lastDirectory = path.dirname(file);
    return { path: file, content: await workspace.readTextFile(file) };
  });

  handle('dialog:save-as', async (suggestedName, content) => {
    const result = await dialog.showSaveDialog(getWindow(), {
      title: 'Sačuvaj kao',
      defaultPath: path.join(lastDirectory, String(suggestedName || 'Main.java')),
      filters: [
        { name: 'Java', extensions: ['java'] },
        { name: 'Svi fajlovi', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePath) return null;
    exam.assertCanWrite(result.filePath);
    workspace.allowFile(result.filePath);
    lastDirectory = path.dirname(result.filePath);
    await workspace.writeTextFile(result.filePath, content);
    return result.filePath;
  });

  // ---- Fajl sistem (samo unutar dozvoljenih putanja — vidi workspace.js) ---------
  handle('fs:read-directory', (dir) => workspace.listDirectory(exam.assertCanRead(workspace.assertAllowed(dir))));
  handle('fs:read-file', (file) => workspace.readTextFile(exam.assertCanRead(workspace.assertAllowed(file))));
  handle('fs:write-file', (file, content) => workspace.writeTextFile(exam.assertCanWrite(workspace.assertAllowed(file)), content));

  const terminalSender = (event) => {
    const contents = getWindow()?.webContents;
    return Boolean(contents && event.sender === contents && event.senderFrame === contents.mainFrame &&
      event.senderFrame?.url === pathToFileURL(rendererFile).href);
  };
  const projectRoot = (root) => {
    const directory = exam.assertCanRead(workspace.assertAllowed(root));
    if (!workspace.roots.has(directory) || path.relative(directory, realpathSync(directory))) {
      throw new Error('Prvo otvorite običan folder projekta.');
    }
    return directory;
  };
  handle('project:search', (root, query, inContents, documents = []) => {
    const directory = projectRoot(root);
    if (!Array.isArray(documents) || documents.length > 200) throw new Error('Previše otvorenih fajlova.');
    let characters = 0;
    const buffers = new Map(documents.map(({ file, text }) => {
      const absolute = workspace.assertAllowed(file);
      if (!exam.contains(directory, absolute) || typeof text !== 'string' || (characters += text.length) > 10_000_000) {
        throw new Error('Neispravni dokumenti projekta.');
      }
      return [absolute, text];
    }));
    return workspace.search(directory, query, inContents === true, buffers);
  }, terminalSender);
  handle('project:create-java', async (root, file, qualifiedName, isPackage) => {
    const directory = projectRoot(root);
    exam.assertCanWrite(exam.assertCanRun(directory));
    let source = directory;
    for (const relative of ['src/main/java', 'src']) {
      const candidate = path.join(directory, relative);
      if ((await fs.lstat(candidate).catch(() => null))?.isDirectory() && !path.relative(candidate, realpathSync(candidate))) {
        source = candidate;
        break;
      }
    }
    if (typeof file === 'string' && /\.java$/i.test(file) && exam.contains(directory, file) && !path.relative(file, realpathSync(file))) {
      const inferred = findSourceRoot(file, detectPackage(await workspace.readTextFile(file)));
      if (exam.contains(directory, inferred)) source = inferred;
    }
    exam.assertCanWrite(exam.assertCanRun(source));
    return workspace.createJava(source, qualifiedName, isPackage === true);
  }, terminalSender);
  handle('language:reset', () => projectLanguages.dispose(), terminalSender);
  handle('language:project', async (root, file, documents, method, position) => {
    const directory = workspace.assertAllowed(root);
    if (!workspace.roots.has(directory)) throw new Error('Prvo otvorite folder projekta.');
    const physicalRoot = realpathSync(directory);
    const protectedExam = (location) => ['ispiti', 'pregledi'].some((name) =>
      exam.contains(path.join(exam.dataPath(), name), location));
    if (protectedExam(directory) || protectedExam(physicalRoot)) return null;
    workspace.assertAllowed(physicalRoot);
    const withinProject = (location) => {
      const absolute = workspace.assertAllowed(location);
      const physical = realpathSync(absolute);
      if (!exam.contains(directory, absolute) || !exam.contains(physicalRoot, physical) || protectedExam(physical)) {
        throw new Error('Fajl mora biti u otvorenom projektu.');
      }
      return absolute;
    };
    const target = withinProject(file);
    if (!Array.isArray(documents) || documents.length > 200 ||
        (method !== 'sync' && ![position?.line, position?.character].every((value) => Number.isSafeInteger(value) && value >= 0))) {
      throw new Error('Neispravan zahtev jezičke analize.');
    }
    let chars = 0;
    const snapshots = documents.map((doc) => {
      if (typeof doc?.text !== 'string' || (chars += doc.text.length) > 10_000_000 ||
          !Number.isSafeInteger(doc.version) || doc.version < 1) throw new Error('Neispravni otvoreni dokumenti.');
      return { file: withinProject(doc.file), text: doc.text, version: doc.version };
    });
    const result = await projectLanguages.feature(directory, target, snapshots, method, position, (event) => {
      const win = getWindow();
      if (win && !win.isDestroyed()) win.webContents.send('language:diagnostics', event);
    });
    if (method !== 'definition' || !result || result.unavailable) return result;
    return (Array.isArray(result) ? result : [result]).filter((item) => {
      try { return Boolean(withinProject(fileFromUri(item.uri || item.targetUri))); } catch { return false; }
    });
  }, terminalSender);
  handle('terminal:start', async (cwd, cols, rows) => {
    if (reviewSandbox.current) throw new Error('Prvo zatvorite testnu kopiju.');
    const contents = getWindow().webContents;
    const directory = exam.assertCanRun(workspace.assertAllowed(exam.active?.directory ?? cwd ?? appInfo.examplesDir));
    if (terminalDirectory && terminalDirectory !== directory) await stopTerminal();
    else if (stoppingTerminal) await stoppingTerminal;
    exam.assertCanRun(directory);
    terminal.start(directory, cols, rows, (message) => {
      if (message.exitCode !== undefined && terminalDirectory === directory) terminalDirectory = null;
      if (!contents.isDestroyed()) contents.send('terminal:event', message);
    });
    terminalDirectory = directory;
  }, terminalSender);
  handle('terminal:write', (data) => {
    if (terminalDirectory) exam.assertCanRun(terminalDirectory);
    terminal.write(data);
  }, terminalSender);
  handle('terminal:resize', (cols, rows) => terminal.resize(cols, rows), terminalSender);
  handle('review:start', async (directory, cols, rows) => {
    if (reviewSandbox.current?.stopping) await reviewSandbox.current.stopping;
    const snapshot = exam.snapshotForTest(directory);
    const contents = getWindow().webContents;
    await reviewSandbox.start(snapshot, cols, rows, (message) => {
      if (!contents.isDestroyed()) contents.send('review:terminal-event', { ...message, directory });
    });
    terminal.dispose();
    terminalDirectory = null;
  }, terminalSender);
  handle('review:write', (directory, data) => {
    exam.snapshotForTest(directory);
    if (reviewSandbox.current?.ready && reviewSandbox.current.directory === directory) reviewSandbox.terminal.write(data);
  }, terminalSender);
  handle('review:resize', (directory, cols, rows) => {
    exam.snapshotForTest(directory);
    if (reviewSandbox.current?.ready && reviewSandbox.current.directory === directory) reviewSandbox.terminal.resize(cols, rows);
  }, terminalSender);
  handle('review:preview', (directory, port) => {
    exam.snapshotForTest(directory);
    return reviewSandbox.preview(directory, port);
  }, terminalSender);
  handle('review:stop', () => {
    exam.verifyRole('PROFESOR');
    return reviewSandbox.stop();
  }, terminalSender);

  handle('exam:identity', initialIdentity);
  handle('exam:login', async (email, password, resume) => {
    await reviewSandbox.stop();
    return exam.login(email, password, resume === true);
  });
  handle('exam:windows-demo-login', async () => {
    await reviewSandbox.stop();
    return exam.loginWindowsDemo();
  });
  handle('exam:logout', async () => {
    await reviewSandbox.stop();
    const work = exam.active;
    exam.logout();
    clearTimeout(examDeadline);
    if (work) await stopExamProcesses(work);
  });
  handle('exam:request', (method, route, body) => exam.request(method, route, body));
  handle('exam:prepare', async (zadatakId, serverCopy) => {
    const previous = exam.active;
    const project = await exam.prepare(zadatakId, serverCopy === true);
    const work = exam.active;
    clearTimeout(examDeadline);
    examDeadline = setTimeout(() => {
      if (exam.active === work) stopExamProcesses(work);
    }, Math.max(0, Math.ceil(work.deadline - performance.now())));
    examDeadline.unref();
    if (previous && previous !== work) await stopExamProcesses(previous);
    if (terminalDirectory && terminalDirectory !== project.directory) await stopTerminal();
    lastDirectory = project.directory;
    return project;
  });
  handle('exam:sync', async (final, poIsteku) => {
    if (final === true && exam.active) await stopExamProcesses(exam.active);
    return exam.sync(final === true, poIsteku === true);
  });
  handle('exam:new-source', () => exam.newSource());
  handle('exam:publish', async (naziv, grupaId) => {
    exam.verifyRole('PROFESOR');
    const result = await dialog.showOpenDialog(getWindow(), {
      title: 'Izaberite folder projekta',
      defaultPath: lastDirectory,
      properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths.length) return null;
    return exam.publish(naziv, grupaId, result.filePaths[0]);
  });
  handle('exam:review', async (itemId, task) => {
    await reviewSandbox.stop();
    return exam.review(itemId, task === true);
  });
  handle('exam:copy-review-locally', (directory) => exam.copyReviewLocally(directory), terminalSender);
  handle('exam:close-review', async (directory) => {
    if (reviewSandbox.current?.directory === directory) await reviewSandbox.stop();
    exam.closeReview(directory);
  }, terminalSender);
  handle('exam:download', async (predmetId, filters) => {
    exam.verifyRole('PROFESOR');
    const result = await dialog.showSaveDialog(getWindow(), {
      title: 'Sa?uvaj re?enja',
      defaultPath: 'resenja.zip',
      filters: [{ name: 'ZIP arhiva', extensions: ['zip'] }],
    });
    if (result.canceled || !result.filePath) return false;
    await exam.download(predmetId, filters, result.filePath);
    return true;
  });

  // ---- Java -----------------------------------------------------------------------
  handle('java:detect', (refresh) => toolchain.detect({ refresh: !!refresh }));

  handle('java:check', (file) => {
    const target = exam.assertCanRead(workspace.assertAllowed(file));
    if (exam.isReviewPath(target)) {
      return { skipped: true, reason: 'Provera kompajlerom je preskočena za kopiju predaje.' };
    }
    return toolchain.check(exam.assertCanRun(target));
  });

  handle('java:language', async (root, documents, file, method, position, options) => {
    const directory = workspace.assertAllowed(root);
    if (!workspace.roots.has(directory)) throw new Error('Prvo otvorite folder Java projekta.');
    const importBuilds = !['ispiti', 'pregledi'].some((name) => exam.contains(path.join(exam.dataPath(), name), directory));
    if (method === 'initialize') {
      await javaLanguage.connection(directory, importBuilds).catch(() => {});
      return null;
    }
    if (method === 'classFile') {
      if (typeof file !== 'string' || !file.startsWith('jdt://contents/') || file.length > 5000) {
        throw new Error('Neispravna putanja Java biblioteke.');
      }
      return javaLanguage.classFile(directory, file);
    }
    const target = workspace.assertAllowed(file);
    const inJavaProject = (location) => exam.contains(directory, location) && path.extname(location).toLowerCase() === '.java' &&
      !path.relative(location, realpathSync(location));
    if (!inJavaProject(target)) {
      throw new Error('Java fajl mora biti u otvorenom projektu.');
    }
    if (!Array.isArray(documents) || documents.length > 200 ||
        (!['documentSymbol', 'formatting', 'sync'].includes(method) && (!Number.isSafeInteger(position?.line) || position.line < 0 ||
          !Number.isSafeInteger(position?.character) || position.character < 0))) {
      throw new Error('Neispravan zahtev Java analize.');
    }
    let chars = 0;
    const snapshots = documents.map((doc) => {
      const file = workspace.assertAllowed(doc?.file);
      if (!inJavaProject(file) ||
          typeof doc.text !== 'string' || (chars += doc.text.length) > 10_000_000) {
        throw new Error('Neispravni Java dokumenti.');
      }
      return { file, text: doc.text };
    });
    let settings;
    if (method === 'formatting') {
      settings = { tabSize: Number.isInteger(options?.tabSize) && options.tabSize > 0 && options.tabSize < 17
        ? options.tabSize : 4, insertSpaces: options?.insertSpaces !== false };
    }
    if (method === 'rename') {
      if (typeof options?.newName !== 'string' || options.newName.length > 200 ||
          !/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(options.newName)) throw new Error('Neispravno Java ime.');
      settings = { newName: options.newName };
    }
    const validateEdit = (edit) => {
      const sources = edit?.documentChanges ? edit.documentChanges.filter((item) => item.textDocument)
        .map((item) => item.textDocument.uri) : Object.keys(edit?.changes || {});
      return sources.every((uri) => {
        try { return inJavaProject(fileURLToPath(uri)); } catch { return false; }
      });
    };
    try {
      const result = await javaLanguage.feature(directory, importBuilds, snapshots, target, method, position, settings);
      if (method === 'rename' && !validateEdit(result)) throw new Error('Izmena obuhvata fajl van otvorenog Java projekta.');
      if (method === 'quickFix') return (result ?? []).filter((action) => validateEdit(action.edit));
      return result;
    } catch (error) {
      if (error.message === 'Java projekat je promenjen.') return null;
      throw error;
    }
  }, terminalSender);

  const startRun = (file, javaOnly = false, mode = 'run', breakpoints = []) => {
    const target = assertProjectFile(workspace.assertAllowed(file));
    const java = path.extname(target).toLowerCase() === '.java';
    if (javaOnly && !java) throw new Error('Otvorite Java fajl.');
    if (!['run', 'test', 'build', 'debug'].includes(mode) || (mode !== 'run' && !java)) throw new Error('Otvorite Java fajl.');
    const access = {
      canInspect: (directory) => {
        if (!workspace.isAllowed(directory)) return false;
        try {
          assertProjectFile(directory);
          return true;
        } catch {
          return false;
        }
      },
      assertProjectFile,
      assertRun: (location) => {
        if (location === path.dirname(target) && !workspace.isAllowed(location)) {
          exam.assertCanRun(location);
          return;
        }
        assertProjectFile(location);
      },
    };
    const resolved = java && !javaOnly ? resolveTarget(target, access, mode === 'debug' ? 'run' : mode) : null;
    const plainJava = java && (!resolved || resolved.kind === 'java');
    if (mode === 'debug' && !plainJava) throw new Error('Ova sesija debuggera zahteva običan Java projekat.');
    if (mode === 'debug' && (!Array.isArray(breakpoints) || breakpoints.length > 100 ||
        breakpoints.some((line) => !Number.isSafeInteger(line) || line < 1))) throw new Error('Neispravne tačke prekida.');

    activeRun?.runner.stop();
    const runner = plainJava ? toolchain : programs;
    const current = { runner, file: target };
    activeRun = current;
    const emit = (event) => {
      if (event.type === 'exit' && activeRun === current) activeRun = null;
      const win = getWindow();
      if (win && !win.isDestroyed()) win.webContents.send('java:run-event', event);
    };
    if (plainJava) return toolchain.run(target, emit, mode === 'debug' ? breakpoints : null);
    if (resolved) resolved.offline = Boolean(exam.active && exam.contains(exam.active.directory, target));
    return programs.run(target, access, emit, resolved);
  };
  handle('java:run', (file) => startRun(file, true));
  handle('program:run', (file, mode, breakpoints) => startRun(file, false, mode, breakpoints), terminalSender);

  on('java:stop', () => activeRun?.runner.stop());
  on('java:stdin', (text) => {
    if (typeof text === 'string') activeRun?.runner.writeStdin(text);
  });
  on('java:stdin-close', () => activeRun?.runner.closeStdin());

  // ---- Stanje prozora ---------------------------------------------------------------
  on('app:set-dirty', (dirty) => onDirtyChanged(!!dirty));
  on('app:vim-state', (enabled) => onVimStateChanged(!!enabled));
}

module.exports = { registerIpcHandlers, isTrustedSender };

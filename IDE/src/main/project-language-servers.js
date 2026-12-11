'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { LspTransport } = require('./lsp-transport');
const { findOnPath } = require('./java-toolchain');
const { isFile } = require('./run-target');
const { stopTree } = require('./process-tree');
const { localToolsDirectory, withLocalTools } = require('./local-tools');

const servers = {
  clangd: { command: 'clangd', hint: 'LLVM/clangd', args: ['--background-index'] },
  pyright: { command: 'pyright-langserver', package: 'pyright', hint: 'npm install -g pyright' },
  gopls: { command: 'gopls', hint: 'go install golang.org/x/tools/gopls@latest', args: [] },
  intelephense: { command: 'intelephense', package: 'intelephense', hint: 'npm install -g intelephense' },
  roslyn: { command: 'Microsoft.CodeAnalysis.LanguageServer', hint: 'csharp-ls (dotnet tool install -g csharp-ls) ili Roslyn Language Server' },
  kotlin: { command: 'kotlin-lsp', hint: 'Kotlin Language Server (fwcd ili JetBrains)' },
  typescript: { command: 'typescript-language-server', package: 'typescript-language-server',
    hint: 'npm install -g typescript typescript-language-server' },
  angular: { command: 'ngserver', package: '@angular/language-server',
    hint: 'npm install -g typescript @angular/language-server @angular/language-service' },
};
const languages = new Map([
  ['.c', ['clangd', 'c']], ['.h', ['clangd', 'c']], ['.cpp', ['clangd', 'cpp']],
  ['.cc', ['clangd', 'cpp']], ['.cxx', ['clangd', 'cpp']], ['.hpp', ['clangd', 'cpp']],
  ['.hh', ['clangd', 'cpp']], ['.hxx', ['clangd', 'cpp']], ['.py', ['pyright', 'python']],
  ['.go', ['gopls', 'go']], ['.php', ['intelephense', 'php']], ['.cs', ['roslyn', 'csharp']],
  ['.kt', ['kotlin', 'kotlin']], ['.kts', ['kotlin', 'kotlin']],
  ['.js', ['typescript', 'javascript']], ['.mjs', ['typescript', 'javascript']], ['.cjs', ['typescript', 'javascript']],
  ['.jsx', ['typescript', 'javascriptreact']], ['.ts', ['typescript', 'typescript']],
  ['.tsx', ['typescript', 'typescriptreact']], ['.mts', ['typescript', 'typescript']], ['.cts', ['typescript', 'typescript']],
]);
const features = new Map([
  ['completion', 'completionProvider'], ['hover', 'hoverProvider'],
  ['signatureHelp', 'signatureHelpProvider'], ['definition', 'definitionProvider'],
]);

function angularRoot(file, root) {
  for (let dir = path.dirname(file);;) {
    if (isFile(path.join(dir, 'angular.json'))) return dir;
    if (!path.relative(root, dir) || dir === path.dirname(dir)) return null;
    dir = path.dirname(dir);
  }
}

function languageFor(file, root) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.html' && angularRoot(file, root)) return ['angular', 'html'];
  return languages.get(ext);
}

function localKotlinServer(env, safePath) {
  const install = path.join(localToolsDirectory, 'kotlin-language-server', 'server');
  const windows = process.platform === 'win32';
  if (!isFile(path.join(install, 'bin', windows ? 'kotlin-language-server.bat' : 'kotlin-language-server'))) return null;
  const javaName = windows ? 'java.exe' : 'java';
  const bundledJava = path.join(localToolsDirectory, 'kotlin-jdk', 'bin', javaName);
  const java = [bundledJava, env.JAVA_HOME && path.join(env.JAVA_HOME, 'bin', javaName)]
    .find((candidate) => candidate && isFile(candidate)) || findOnPath('java', safePath);
  if (!java) throw new Error('Kotlin Language Server zahteva JDK 21. Podesite JAVA_HOME ili dodajte java u PATH.');
  return { exe: java, args: ['-cp', path.join(install, 'lib', '*'), 'org.javacs.kt.MainKt'] };
}

function serverCommand(key, root, env = process.env) {
  const spec = servers[key];
  const windows = process.platform === 'win32';
  const args = spec.args || ['--stdio'];
  const executableEnv = env === process.env ? withLocalTools(env) : env;
  const directories = (executableEnv.PATH || executableEnv.Path || '').split(path.delimiter)
    .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1')).filter(path.isAbsolute);
  const safePath = { PATH: directories.join(path.delimiter) };
  const installedNode = findOnPath('node', safePath);
  const electronNode = env === process.env && process.versions.electron;
  const node = electronNode ? process.execPath : installedNode;
  const npmRoots = [path.resolve(__dirname, '..', '..', 'node_modules'),
    ...[...directories, installedNode && path.dirname(installedNode), env.APPDATA && path.join(env.APPDATA, 'npm')]
    .filter(Boolean).flatMap((dir) => windows ? [path.join(dir, 'node_modules')]
      : [path.join(dir, 'node_modules'), path.resolve(dir, '..', 'lib', 'node_modules')])];

  if (spec.package && node) {
    for (const dir of npmRoots) {
      const folder = path.join(dir, spec.package);
      const manifest = path.join(folder, 'package.json');
      if (!isFile(manifest)) continue;
      try {
        const { bin } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
        const script = typeof bin === 'string' ? bin : bin?.[spec.command];
        if (typeof script !== 'string') continue;
        const entry = path.resolve(folder, script);
        if (path.relative(folder, entry).startsWith('..') || !isFile(entry)) continue;
        const extra = key === 'angular' ? ['--tsProbeLocations', [root, dir].join(','),
          '--ngProbeLocations', [root, dir].join(',')] : [];
        return { exe: node, args: [entry, ...args, ...extra],
          ...(electronNode ? { extraEnv: { ELECTRON_RUN_AS_NODE: '1' } } : {}) };
      } catch {
        // A broken installation should not hide another copy on PATH.
      }
    }
  }

  const home = env.USERPROFILE || env.HOME || os.homedir();
  const defaults = key === 'gopls' ? [path.join(env.GOBIN || path.join(home, 'go', 'bin'), windows ? 'gopls.exe' : 'gopls')]
    : key === 'clangd' && windows ? [path.join(env.ProgramFiles || 'C:\\Program Files', 'LLVM', 'bin', 'clangd.exe'),
      path.join(env.ProgramFiles || 'C:\\Program Files', 'CodeBlocks', 'MinGW', 'bin', 'clangd.exe')] : [];
  const exe = findOnPath(spec.command, safePath) || defaults.find(isFile);
  if (exe) {
    return { exe, args: key === 'angular' ? [...args, '--tsProbeLocations', root, '--ngProbeLocations', root] : args };
  }
  if (key === 'roslyn') {
    const csharp = findOnPath('csharp-ls', safePath) || findOnPath('csharp-ls', { PATH: path.join(home, '.dotnet', 'tools') });
    if (csharp) return { exe: csharp, args: [] };
  }
  if (key === 'kotlin') {
    const local = env === process.env && localKotlinServer(env, safePath);
    if (local) return local;
    const community = findOnPath('kotlin-language-server', safePath);
    if (community) return { exe: community, args: [] };
  }
  if (key === 'kotlin' && windows) {
    const script = directories.flatMap((dir) => ['.cmd', '.bat'].map((ext) => path.join(dir, spec.command + ext))).find(isFile);
    if (script) return {
      exe: path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'),
      args: ['/d', '/v:off', '/s', '/c', '""%RCODE_KOTLIN_LSP%" --stdio"'],
      options: { windowsVerbatimArguments: true },
      extraEnv: { RCODE_KOTLIN_LSP: script },
    };
  }
  const error = new Error('Jezički server ' + spec.command + ' nije pronađen. Instalirajte ' + spec.hint + ' i dodajte alat u PATH.');
  error.code = 'LSP_MISSING';
  throw error;
}

class ProjectLanguageServers extends LspTransport {
  constructor() {
    super();
    this.sessions = new Map();
  }

  connection(key, root, report) {
    const id = JSON.stringify([root, key]);
    if (!this.sessions.has(id)) {
      const launch = serverCommand(key, root);
      const session = { id, root, key, documents: new Map(), pending: new Map(), sequence: 0,
        buffer: Buffer.alloc(0), settings: {} };
      this.sessions.set(id, session);
      session.onNotification = ({ method, params }) => {
        if (method !== 'textDocument/publishDiagnostics' || !Array.isArray(params?.diagnostics)) return;
        const location = fileFromUri(params.uri);
        if (!location) return;
        const doc = session.documents.get(pathToFileURL(location).href) ??
          [...session.documents.values()].find((item) => !path.relative(item.file, location));
        if (doc && (params.version == null || params.version === doc.lspVersion)) {
          report({ root, key, file: doc.file, version: doc.version, diagnostics: params.diagnostics.slice(0, 500) });
        }
      };
      session.ready = this.start(session, launch).catch((error) => {
        this.fail(session, error);
        throw error;
      });
    }
    return this.sessions.get(id).ready;
  }

  async start(session, { exe, args, options, extraEnv }) {
    const env = Object.fromEntries(Object.entries(withLocalTools()).filter(([key]) =>
      /^(path|systemroot|windir|temp|tmp|tmpdir|userprofile|home|appdata|localappdata|programfiles(\(x86\))?|lang|java_home|dotnet_root|gopath|goroot|gobin|pathext|comspec|xdg_.*)$/i.test(key)));
    const child = session.child = spawn(exe, args, {
      cwd: session.root, windowsHide: true, detached: process.platform !== 'win32', ...options, env: { ...env, ...extraEnv },
    });
    session.stop = () => stopTree(child);
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (text) => { stderr = (stderr + text).slice(-1500); });
    child.stdout.on('data', (chunk) => this.read(session, chunk));
    child.stdin.on('error', () => {});
    child.on('error', (error) => this.fail(session, error));
    child.on('close', () => this.fail(session, new Error(session.key + ' je zaustavljen. ' + stderr.trim())));
    const uri = pathToFileURL(session.root).href;
    const result = await this.sendRequest(session, 'initialize', {
      processId: process.pid, rootUri: uri, rootPath: session.root,
      workspaceFolders: [{ uri, name: path.basename(session.root) }],
      capabilities: {
        general: { positionEncodings: ['utf-16'] },
        workspace: { configuration: true, workspaceFolders: true },
        textDocument: {
          completion: { completionItem: { snippetSupport: true, insertReplaceSupport: true, documentationFormat: ['markdown', 'plaintext'] } },
          publishDiagnostics: { versionSupport: true },
          signatureHelp: { signatureInformation: { parameterInformation: { labelOffsetSupport: true } } },
        },
      },
      ...(session.key === 'typescript' ? { initializationOptions: { disableAutomaticTypingAcquisition: true } } : {}),
    }, 30_000);
    session.capabilities = result?.capabilities || {};
    this.send(session, { method: 'initialized', params: {} });
    this.send(session, { method: 'workspace/didChangeConfiguration', params: { settings: session.settings } });
    return session;
  }

  synchronize(session, snapshots) {
    const incoming = new Map(snapshots.map((doc) => [pathToFileURL(doc.file).href, doc]));
    for (const uri of session.documents.keys()) {
      if (!incoming.has(uri)) {
        this.send(session, { method: 'textDocument/didClose', params: { textDocument: { uri } } });
        session.documents.delete(uri);
      }
    }
    const sync = session.capabilities.textDocumentSync;
    for (const [uri, doc] of incoming) {
      const previous = session.documents.get(uri);
      if (previous?.version === doc.version && previous.text === doc.text) continue;
      const version = (previous?.lspVersion || 0) + 1;
      session.documents.set(uri, { ...doc, lspVersion: version });
      if (!previous) {
        this.send(session, { method: 'textDocument/didOpen', params: {
          textDocument: { uri, languageId: doc.languageId, text: doc.text, version },
        } });
      } else {
        const change = { text: doc.text };
        if ((sync?.change ?? sync) === 2) {
          const lines = previous.text.split(/\r\n|\r|\n/);
          change.range = { start: { line: 0, character: 0 }, end: { line: lines.length - 1, character: lines.at(-1).length } };
        }
        this.send(session, { method: 'textDocument/didChange', params: {
          textDocument: { uri, version }, contentChanges: [change],
        } });
      }
    }
  }

  async feature(root, file, snapshots, method, position, report) {
    if (method !== 'sync' && !features.has(method)) throw new Error('Nepodržana jezička analiza.');
    const language = languageFor(file, root);
    if (!language) return null;
    const [key] = language;
    let session;
    try {
      session = await this.connection(key, root, report);
    } catch (error) {
      if (error.code === 'LSP_MISSING') return { unavailable: error.message };
      throw error;
    }
    if (session.closed) return null;
    this.synchronize(session, snapshots.flatMap((doc) => {
      const match = languageFor(doc.file, root);
      return match?.[0] === key ? [{ ...doc, languageId: match[1] }] : [];
    }));
    if (method === 'sync' || !session.capabilities[features.get(method)]) return null;
    return this.sendRequest(session, 'textDocument/' + method, {
      textDocument: { uri: pathToFileURL(file).href }, position,
      ...(method === 'completion' ? { context: { triggerKind: 1 } } : {}),
    }, 7000);
  }

  fail(session, error) {
    if (this.sessions.get(session.id) === session) this.sessions.delete(session.id);
    super.fail(session, error);
  }

  dispose() {
    for (const session of this.sessions.values()) this.fail(session, new Error('Otvoreni projekat je promenjen.'));
  }
}

function fileFromUri(uri) {
  try { return fileURLToPath(uri); } catch { return null; }
}

module.exports = { ProjectLanguageServers, languageFor, serverCommand, fileFromUri };

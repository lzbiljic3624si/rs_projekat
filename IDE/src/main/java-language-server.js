'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const { LspTransport } = require('./lsp-transport');
const requests = new Set(['completion', 'hover', 'signatureHelp', 'definition', 'typeDefinition',
  'implementation', 'references', 'documentSymbol', 'typeHierarchy', 'formatting', 'prepareRename', 'rename', 'quickFix', 'sync']);

async function findServer() {
  const extensions = path.join(os.homedir(), '.vscode', 'extensions');
  const installed = (await fs.readdir(extensions).catch(() => [])).filter((name) => /^redhat\.java-\d/.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  for (const root of [process.env.JDTLS_HOME, ...installed.map((name) => path.join(extensions, name, 'server'))].filter(Boolean)) {
    const plugins = await fs.readdir(path.join(root, 'plugins')).catch(() => []);
    const launcher = plugins.find((name) => /^org\.eclipse\.equinox\.launcher_.*\.jar$/.test(name));
    if (launcher) return { root, launcher: path.join(root, 'plugins', launcher) };
  }
  return null;
}

class JavaLanguageServer extends LspTransport {
  constructor({ toolchain }) {
    super();
    this.toolchain = toolchain;
    this.installation = findServer();
  }

  async connection(root, importBuilds) {
    if (this.current?.root !== root) {
      this.dispose();
      const diagnostics = new Map();
      const session = { root, documents: new Map(), classFiles: new Set(), pending: new Map(), sequence: 0, buffer: Buffer.alloc(0),
        diagnostics, onNotification({ method, params }) {
          if (method === 'textDocument/publishDiagnostics') diagnostics.set(params.uri, params.diagnostics);
        } };
      this.current = session;
      session.ready = this.start(session, importBuilds).catch((error) => {
        if (this.current === session) this.dispose();
        throw error;
      });
    }
    return this.current.ready;
  }

  async start(session, importBuilds) {
    const installation = await this.installation;
    if (!installation) throw new Error('Eclipse JDT LS nije pronađen. Podesite JDTLS_HOME ili instalirajte Java ekstenziju za VS Code.');
    const { root, launcher } = installation;
    const javaInfo = await this.toolchain.detect();
    const exe = process.platform === 'win32' ? 'java.exe' : 'java';
    const runtimes = path.join(root, '..', 'jre');
    const candidate = (await fs.readdir(runtimes).catch(() => []))[0];
    const bundled = candidate && path.join(runtimes, candidate, 'bin', exe);
    const embedded = bundled && await fs.access(bundled).then(() => bundled, () => null);
    const java = embedded || (javaInfo.major >= 21 ? javaInfo.java : null);
    if (!java) throw new Error('Eclipse JDT LS zahteva JDK 21 ili noviji.');
    const platform = { win32: 'win', darwin: 'mac', linux: 'linux' }[process.platform];
    const bundledConfig = path.join(root, 'config_' + platform + (process.arch === 'arm64' && platform !== 'win' ? '_arm' : ''));
    const data = await fs.mkdtemp(path.join(os.tmpdir(), 'rcode-jdt-'));
    const config = path.join(data, 'configuration');
    await fs.mkdir(config);
    await fs.copyFile(path.join(bundledConfig, 'config.ini'), path.join(config, 'config.ini'));
    if (session.closed) {
      await fs.rm(data, { recursive: true, force: true });
      throw new Error('Java projekat je promenjen.');
    }
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(path|systemroot|windir|temp|tmp|tmpdir|userprofile|home|appdata|localappdata|programfiles|lang|java_home|m2_home|maven_home|gradle_user_home)$/i.test(key)));
    const settings = {
      java: {
        autobuild: { enabled: false },
        import: { generatesMetadataFilesAtProjectRoot: false,
          maven: { enabled: importBuilds }, gradle: { enabled: importBuilds } },
        project: { importOnFirstTimeStartup: 'automatic', resourceFilters: ['node_modules', '\\.git'],
          referencedLibraries: ['lib/**/*.jar'] },
        configuration: { updateBuildConfiguration: 'automatic', runtimes: javaInfo.available ? [
          { name: 'JavaSE-' + javaInfo.major, path: path.dirname(path.dirname(javaInfo.java)), default: true },
        ] : [] },
        completion: { overwrite: true },
        signatureHelp: { enabled: true, description: { enabled: true } },
      },
    };
    session.settings = settings;
    session.child = spawn(java, [
      '-Declipse.application=org.eclipse.jdt.ls.core.id1', '-Dosgi.bundles.defaultStartLevel=4',
      '-Declipse.product=org.eclipse.jdt.ls.core.product', '-Xmx1G',
      '--add-modules=ALL-SYSTEM', '--add-opens=java.base/java.util=ALL-UNNAMED', '--add-opens=java.base/java.lang=ALL-UNNAMED',
      '-jar', launcher, '-configuration', config, '-data', path.join(data, 'workspace'),
    ], { cwd: data, env, windowsHide: true });
    session.child.stdout.on('data', (chunk) => this.read(session, chunk));
    let stderr = '';
    session.child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-1200); });
    session.child.stdin.on('error', () => {});
    session.child.on('error', (error) => this.fail(session, error));
    session.child.on('close', () => {
      this.fail(session, new Error('Java jezički server je zaustavljen. ' + stderr.trim()));
      fs.rm(data, { recursive: true, force: true, maxRetries: 4 }).catch(() => {});
    });
    const uri = pathToFileURL(session.root).href;
    const folders = [{ uri, name: path.basename(session.root) }];
    await this.sendRequest(session, 'initialize', {
      processId: process.pid, rootUri: uri, workspaceFolders: folders,
      capabilities: {
        workspace: { configuration: true, workspaceFolders: true,
          workspaceEdit: { documentChanges: true, resourceOperations: ['rename', 'create', 'delete'] } },
        textDocument: {
          completion: { completionItem: { snippetSupport: true, documentationFormat: ['markdown', 'plaintext'] } },
          signatureHelp: { contextSupport: true, signatureInformation: { parameterInformation: { labelOffsetSupport: true } } },
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          typeHierarchy: {},
          rename: { prepareSupport: true },
          codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ['quickfix'] } } },
        },
      },
      initializationOptions: { workspaceFolders: [uri], settings,
        extendedClientCapabilities: { classFileContentsSupport: true } },
    }, 45_000);
    this.send(session, { method: 'initialized', params: {} });
    this.send(session, { method: 'workspace/didChangeConfiguration', params: { settings } });
    return session;
  }

  async feature(root, importBuilds, openDocuments, file, method, position, options) {
    if (!requests.has(method)) throw new Error('Nepodržana Java analiza.');
    const session = await this.connection(root, importBuilds);
    const next = new Set(openDocuments.map((doc) => doc.file));
    for (const [previous] of session.documents) {
      if (next.has(previous)) continue;
      this.send(session, { method: 'textDocument/didClose', params: { textDocument: { uri: pathToFileURL(previous).href } } });
      session.diagnostics.delete(pathToFileURL(previous).href);
      session.documents.delete(previous);
    }
    for (const doc of openDocuments) {
      const previous = session.documents.get(doc.file);
      if (previous?.text === doc.text) continue;
      const item = { uri: pathToFileURL(doc.file).href, version: (previous?.version ?? 0) + 1 };
      if (previous) {
        this.send(session, { method: 'textDocument/didChange', params: { textDocument: item, contentChanges: [{ text: doc.text }] } });
      } else {
        this.send(session, { method: 'textDocument/didOpen', params: { textDocument: { ...item, languageId: 'java', text: doc.text } } });
      }
      session.documents.set(doc.file, { text: doc.text, version: item.version });
    }
    const params = { textDocument: { uri: pathToFileURL(file).href } };
    if (method === 'sync') return null;
    if (!['documentSymbol', 'formatting', 'quickFix'].includes(method)) params.position = position;
    if (method === 'formatting') params.options = options;
    if (method === 'rename') params.newName = options.newName;
    if (method === 'quickFix') {
      const diagnostics = (session.diagnostics.get(params.textDocument.uri) || []).filter(({ range }) =>
        range.start.line <= position.line && position.line <= range.end.line);
      return this.sendRequest(session, 'textDocument/codeAction', {
        ...params, range: { start: position, end: position }, context: { diagnostics, only: ['quickfix'] },
      });
    }
    if (method === 'references') params.context = { includeDeclaration: true };
    if (method === 'signatureHelp') params.context = { triggerKind: 1, isRetrigger: false };
    if (method === 'typeHierarchy') {
      const [item] = await this.sendRequest(session, 'textDocument/prepareTypeHierarchy', params) || [];
      if (!item) return null;
      const [parents, children] = await Promise.all([
        this.sendRequest(session, 'typeHierarchy/supertypes', { item }),
        this.sendRequest(session, 'typeHierarchy/subtypes', { item }),
      ]);
      return { item, parents: parents || [], children: children || [] };
    }
    const result = await this.sendRequest(session, 'textDocument/' + method, params);
    if (['definition', 'typeDefinition', 'implementation', 'references'].includes(method)) {
      for (const location of Array.isArray(result) ? result : result ? [result] : []) {
        const uri = location.uri || location.targetUri;
        if (uri?.startsWith('jdt://contents/')) session.classFiles.add(uri);
      }
    }
    return result;
  }

  async classFile(root, uri) {
    const session = this.current;
    if (session?.root !== root || !session.classFiles.has(uri)) throw new Error('Java biblioteka nije deo tekućeg pregleda.');
    return this.sendRequest(session, 'java/classFileContents', { uri });
  }

  dispose() {
    if (this.current) this.fail(this.current, new Error('Java projekat je promenjen.'));
  }
}

module.exports = { JavaLanguageServer };

(function () {
  'use strict';
  const VK = window.RCode;
  VK.registerJavaLanguage = function ({ monaco, editor, api, documents, explorer, panel }) {
    const { range, completion, hover, signatureHelp } = VK.languageItems(monaco);
    let attemptedRoot;
    let unavailable;

    const inRoot = (file, root) => {
      if (!file || !root) return false;
      const prefix = root.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
      return VK.samePath(file.replace(/\\/g, '/').slice(0, prefix.length), prefix);
    };

    async function query(model, method, position, token, options) {
      const root = explorer.root?.path;
      const doc = documents.docs.find((doc) => doc.model === model);
      if (!inRoot(doc?.path, root) || token?.isCancellationRequested || unavailable === root) return null;
      const version = model.getVersionId();
      const open = documents.docs.filter((item) => documents.isJava(item) && inRoot(item.path, root))
        .map((item) => ({ file: item.path, text: item.model.getValue() }));
      try {
        const result = await api.javaLanguage(root, open, doc.path, method,
          position && { line: position.lineNumber - 1, character: position.column - 1 }, options);
        return token?.isCancellationRequested || model.isDisposed() || version !== model.getVersionId() ||
          explorer.root?.path !== root ? null : result;
      } catch (error) {
        const text = VK.errorMessage(error);
        if (/JDT LS nije pronađen|JDT LS zahteva/.test(text) && unavailable !== root) {
          unavailable = root;
          VK.toast(text, 'warning');
        }
        if (['rename', 'prepareRename', 'formatting', 'quickFix'].includes(method)) throw error;
        return null;
      }
    }

    documents.on('activated', (doc) => {
      const root = explorer.root?.path;
      if (documents.isJava(doc) && inRoot(doc.path, root) && attemptedRoot !== root) {
        attemptedRoot = root;
        api.javaLanguage(root, [], null, 'initialize').catch(() => {});
      }
      if (documents.isJava(doc)) query(doc.model, 'sync');
    });
    const sync = VK.debounce((doc) => {
      if (documents.isJava(doc) && !doc.model.isDisposed()) query(doc.model, 'sync');
    }, 350);
    documents.on('changed', sync);

    VK.registerJavaCompletion(monaco, editor, query, completion);
    monaco.languages.registerHoverProvider('java', {
      provideHover: async (model, position, token) => hover(await query(model, 'hover', position, token)),
    });
    monaco.languages.registerSignatureHelpProvider('java', {
      signatureHelpTriggerCharacters: ['(', ','],
      signatureHelpRetriggerCharacters: [',', ')'],
      provideSignatureHelp: async (model, position, token) => signatureHelp(await query(model, 'signatureHelp', position, token)),
    });

    const locations = (response) => (Array.isArray(response) ? response : response ? [response] : [])
      .filter((item) => /^(?:file:|jdt:\/\/contents\/)/.test(item.uri || item.targetUri))
      .map((item) => {
        const raw = item.uri || item.targetUri;
        const uri = monaco.Uri.parse(raw);
        if (uri.scheme === 'jdt') libraryUris.set(uri.toString(), raw);
        return { uri, range: range(item.range || item.targetSelectionRange) };
      });
    const libraryUris = new Map();
    for (const name of ['Definition', 'TypeDefinition', 'Implementation']) {
      const method = name[0].toLowerCase() + name.slice(1);
      monaco.languages['register' + name + 'Provider']('java', {
        ['provide' + name]: async (model, position, token) => locations(await query(model, method, position, token)),
      });
    }
    monaco.languages.registerReferenceProvider('java', {
      provideReferences: async (model, position, _, token) => locations(await query(model, 'references', position, token)),
    });
    monaco.languages.registerDocumentSymbolProvider('java', {
      async provideDocumentSymbols(model, token) {
        const result = await query(model, 'documentSymbol', null, token);
        const convert = (symbol) => ({
          name: symbol.name, detail: symbol.detail || '', kind: Math.max(0, symbol.kind - 1), tags: [],
          range: range(symbol.range || symbol.location.range), selectionRange: range(symbol.selectionRange || symbol.location.range),
          children: symbol.children?.map(convert),
        });
        return result?.map(convert) || [];
      },
    });

    const writable = (doc) => doc && !doc.readOnly && !VK.app.exam.isReadOnly(doc.path);
    const versions = () => new Map(documents.docs.map((doc) => [doc.model.uri.toString(), doc.model.getVersionId()]));
    async function workspaceEdit(response, root, before, token, open = false) {
      const changes = response?.documentChanges ?? Object.entries(response?.changes || {}).map(([uri, edits]) => ({
        textDocument: { uri }, edits,
      }));
      if (changes.some((change) => !change.textDocument || !Array.isArray(change.edits))) {
        throw new Error('Izmena zahteva preimenovanje ili kreiranje fajla. Java izvorni fajlovi nisu promenjeni.');
      }
      const targets = changes.map(({ textDocument, edits }) => ({ uri: monaco.Uri.parse(textDocument.uri), edits }));
      if (targets.some(({ uri }) => uri.scheme !== 'file' || !/\.java$/i.test(uri.fsPath) || !inRoot(uri.fsPath, root))) {
        throw new Error('Izmena obuhvata fajl van otvorenog Java projekta.');
      }
      const previous = documents.active;
      let lastOpened;
      try {
        for (const { uri } of targets) {
          if (token?.isCancellationRequested || explorer.root?.path !== root) return [];
          if (!documents.find(uri.fsPath)) {
            if (!open) return [];
            lastOpened = await documents.open(uri.fsPath);
          }
        }
        return targets.flatMap(({ uri, edits }) => {
          const doc = documents.find(uri.fsPath);
          const saved = before.get(doc?.model.uri.toString());
          if (!writable(doc) || (saved === undefined ? documents.isDirty(doc) : saved !== doc.model.getVersionId())) {
            throw new Error('Fajl je promenjen ili zaključan. Ponovite komandu.');
          }
          return edits.map((edit) => ({
            resource: doc.model.uri, versionId: doc.model.getVersionId(),
            textEdit: { range: range(edit.range), text: edit.newText },
          }));
        });
      } finally {
        if (previous && documents.active === lastOpened) documents.activate(previous);
      }
    }

    monaco.languages.registerDocumentFormattingEditProvider('java', {
      async provideDocumentFormattingEdits(model, settings, token) {
        try {
          return (await query(model, 'formatting', null, token, settings) || [])
            .map((edit) => ({ range: range(edit.range), text: edit.newText }));
        } catch (error) {
          VK.toast(VK.errorMessage(error), 'error');
          return [];
        }
      },
    });
    monaco.languages.registerRenameProvider('java', {
      async resolveRenameLocation(model, position, token) {
        try {
          const result = await query(model, 'prepareRename', position, token);
          if (!result) return { rejectReason: 'Java simbol ne može da se preimenuje.' };
          const selection = range(result.range || result);
          return { range: selection, text: result.placeholder || model.getValueInRange(selection) };
        } catch (error) {
          return { rejectReason: VK.errorMessage(error) };
        }
      },
      async provideRenameEdits(model, position, newName, token) {
        const root = explorer.root?.path;
        const before = versions();
        try {
          const response = await query(model, 'rename', position, token, { newName });
          if (!response) return { edits: [], rejectReason: 'Java simbol ne može da se preimenuje.' };
          return { edits: await workspaceEdit(response, root, before, token, true) };
        } catch (error) {
          return { edits: [], rejectReason: VK.errorMessage(error) };
        }
      },
    });
    monaco.languages.registerCodeActionProvider('java', {
      providedCodeActionKinds: ['quickfix'],
      async provideCodeActions(model, selection, _, token) {
        const root = explorer.root?.path;
        const before = versions();
        const actions = [];
        try {
          const position = { lineNumber: selection.startLineNumber, column: selection.startColumn };
          for (const action of await query(model, 'quickFix', position, token) || []) {
            if (!action.edit || action.disabled || action.command) continue;
            const edits = await workspaceEdit(action.edit, root, before, token).catch(() => []);
            if (edits.length) actions.push({ title: action.title, kind: 'quickfix', edit: { edits }, isPreferred: action.isPreferred });
          }
        } catch (error) {
          if (!token.isCancellationRequested) VK.toast(VK.errorMessage(error), 'warning');
        }
        return { actions, dispose() {} };
      },
    });
    editor.addAction({
      id: 'rcode.java.typeHierarchy', label: 'Prikaži hijerarhiju Java tipa',
      precondition: 'editorLangId == java', contextMenuGroupId: 'navigation',
      async run() {
        const model = editor.getModel();
        const result = await query(model, 'typeHierarchy', editor.getPosition());
        if (!result) { VK.toast('Postavite kursor na Java tip u otvorenom projektu.', 'warning'); return; }
        const describe = (type) => [type.name, type.detail].filter(Boolean).join(' · ');
        panel.show('output');
        panel.appendLine('Hijerarhija tipa ' + describe(result.item));
        panel.appendLine('Nadtipovi: ' + (result.parents.map(describe).join(', ') || 'nema'));
        panel.appendLine('Podtipovi: ' + (result.children.map(describe).join(', ') || 'nema u projektu'));
      },
    });
    async function openLocation(resource, selection) {
      const root = explorer.root?.path;
      if (resource.scheme === 'file' && inRoot(resource.fsPath, root)) {
        await documents.open(resource.fsPath);
      } else if (resource.scheme === 'jdt' && libraryUris.has(resource.toString())) {
        const text = await api.javaLanguage(root, [], libraryUris.get(resource.toString()), 'classFile');
        if (typeof text !== 'string') return false;
        documents.openLibrarySource(resource, text);
      } else return false;
      if (selection && 'startLineNumber' in selection) {
        editor.setSelection(selection);
        editor.revealRangeInCenter(selection);
      } else if (selection) {
        editor.setPosition(selection);
        editor.revealPositionInCenter(selection);
      }
      return true;
    }
    editor.addAction({
      id: 'rcode.java.definition', label: 'Idi na Java definiciju',
      keybindings: [monaco.KeyCode.F12], precondition: 'editorLangId == java',
      contextMenuGroupId: 'navigation',
      async run() {
        try {
          const response = await query(editor.getModel(), 'definition', editor.getPosition());
          const [target] = locations(response);
          if (target && await openLocation(target.uri, target.range)) return;
          VK.toast('Definicija nije pronađena u otvorenom Java projektu.', 'warning');
        } catch (error) {
          VK.toast(VK.errorMessage(error), 'error');
        }
      },
    });
    editor.addAction({
      id: 'rcode.java.intellijDefinition', label: 'Idi na deklaraciju (Ctrl+B)',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyB],
      precondition: 'editorLangId == java && !rcodeVim',
      run: () => editor.getAction('rcode.java.definition').run(),
    });
    monaco.editor.registerEditorOpener({
      openCodeEditor: (source, resource, selection) => source === editor && openLocation(resource, selection),
    });
  };
})();

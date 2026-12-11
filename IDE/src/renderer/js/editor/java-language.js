(function () {
  'use strict';
  const VK = window.RCode;
  const itemKinds = ['Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface', 'Module',
    'Property', 'Unit', 'Value', 'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference', 'Folder',
    'EnumMember', 'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter'];
  const markdown = (value) => ({ value, isTrusted: false, supportHtml: false });

  VK.registerJavaLanguage = function ({ monaco, editor, api, documents, explorer, panel }) {
    const positionAt = ({ line, character }) => ({ lineNumber: line + 1, column: character + 1 });
    const range = ({ start, end }) => monaco.Range.fromPositions(positionAt(start), positionAt(end));
    const documentation = (content) => {
      if (!content) return undefined;
      if (typeof content === 'string') return content;
      return content.kind === 'markdown' ? markdown(content.value) : content.value;
    };
    let attemptedRoot;
    let unavailable;

    const inRoot = (file, root) => {
      if (!file || !root) return false;
      const prefix = root.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
      return VK.samePath(file.replace(/\\/g, '/').slice(0, prefix.length), prefix);
    };

    async function query(model, method, position, token) {
      const root = explorer.root?.path;
      const doc = documents.docs.find((doc) => doc.model === model);
      if (!inRoot(doc?.path, root) || token?.isCancellationRequested || unavailable === root) return null;
      const version = model.getVersionId();
      const open = documents.docs.filter((item) => documents.isJava(item) && inRoot(item.path, root))
        .map((item) => ({ file: item.path, text: item.model.getValue() }));
      try {
        const result = await api.javaLanguage(root, open, doc.path, method,
          position && { line: position.lineNumber - 1, character: position.column - 1 });
        return token?.isCancellationRequested || model.isDisposed() || version !== model.getVersionId() ||
          explorer.root?.path !== root ? null : result;
      } catch (error) {
        const text = VK.errorMessage(error);
        if (/JDT LS nije pronađen|JDT LS zahteva/.test(text) && unavailable !== root) {
          unavailable = root;
          VK.toast(text, 'warning');
        }
        return null;
      }
    }

    documents.on('activated', (doc) => {
      const root = explorer.root?.path;
      if (documents.isJava(doc) && inRoot(doc.path, root) && attemptedRoot !== root) {
        attemptedRoot = root;
        api.javaLanguage(root, [], null, 'initialize').catch(() => {});
      }
    });

    VK.registerJavaCompletion(monaco, editor, query, (result, model, position) => {
      const word = model.getWordAtPosition(position);
      const defaultRange = new monaco.Range(position.lineNumber, word?.startColumn ?? position.column,
        position.lineNumber, word?.endColumn ?? position.column);
      return (Array.isArray(result) ? result : result?.items || []).map((item) => {
        const edit = item.textEdit;
        const replacement = edit?.range ? range(edit.range)
          : edit?.insert && edit?.replace ? { insert: range(edit.insert), replace: range(edit.replace) } : defaultRange;
        return {
          label: item.labelDetails ? { label: item.label, ...item.labelDetails } : item.label,
          kind: monaco.languages.CompletionItemKind[itemKinds[item.kind - 1]] ?? monaco.languages.CompletionItemKind.Text,
          detail: item.detail,
          documentation: documentation(item.documentation),
          sortText: item.sortText,
          filterText: item.filterText,
          insertText: edit?.newText ?? item.insertText ?? item.label,
          insertTextRules: item.insertTextFormat === 2 ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
          range: replacement,
          additionalTextEdits: item.additionalTextEdits?.map((extra) => ({ range: range(extra.range), text: extra.newText })),
        };
      });
    });

    monaco.languages.registerHoverProvider('java', {
      async provideHover(model, position, token) {
        const result = await query(model, 'hover', position, token);
        if (!result?.contents) return null;
        const contents = (Array.isArray(result.contents) ? result.contents : [result.contents]).map((content) =>
          markdown(typeof content === 'string' ? content : content.language ?
            '\u0060\u0060\u0060' + content.language + '\n' + content.value + '\n\u0060\u0060\u0060' : content.value));
        return { contents, range: result.range && range(result.range) };
      },
    });
    monaco.languages.registerSignatureHelpProvider('java', {
      signatureHelpTriggerCharacters: ['(', ','],
      signatureHelpRetriggerCharacters: [',', ')'],
      async provideSignatureHelp(model, position, token) {
        const result = await query(model, 'signatureHelp', position, token);
        if (!result?.signatures?.length) return null;
        const signatures = result.signatures.map((signature) => ({
          label: signature.label, documentation: documentation(signature.documentation),
          parameters: (signature.parameters || []).map((param) => ({ label: param.label, documentation: documentation(param.documentation) })),
        }));
        return { value: { signatures, activeSignature: result.activeSignature ?? 0, activeParameter: result.activeParameter ?? 0 },
          dispose() {} };
      },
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
    monaco.editor.registerEditorOpener({
      openCodeEditor: (source, resource, selection) => source === editor && openLocation(resource, selection),
    });
  };
})();

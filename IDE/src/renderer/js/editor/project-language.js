(function () {
  'use strict';
  const VK = window.RCode;
  const groups = {
    c: 'c', cpp: 'c', python: 'python', go: 'go', php: 'php', csharp: 'csharp', kotlin: 'kotlin',
    javascript: 'typescript', typescript: 'typescript', html: 'html',
  };
  const owner = 'project-language';

  VK.registerProjectLanguage = function ({ monaco, editor, api, documents, explorer }) {
    const { range, completion, hover, signatureHelp } = VK.languageItems(monaco);
    const timers = new Map();
    const missing = new Map();
    const warned = new Set();
    let rootGeneration = 0;
    let ready = Promise.resolve();

    function inside(file, root) {
      if (!file || !root) return false;
      const prefix = root.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
      return VK.samePath(file.replace(/\\/g, '/').slice(0, prefix.length), prefix);
    }

    const groupOf = (doc) => groups[doc?.model?.getLanguageId()];

    async function query(doc, method, position, token, showWarning = false) {
      const root = explorer.root?.path;
      const group = groupOf(doc);
      if (!group || !inside(doc.path, root) || token?.isCancellationRequested) return null;
      const generation = rootGeneration;
      const model = doc.model;
      const version = model.isDisposed() ? null : model.getVersionId();
      const warn = (text) => {
        if (showWarning && !warned.has(group)) {
          warned.add(group);
          VK.toast(text, 'warning');
        }
      };
      if (missing.has(group)) {
        warn(missing.get(group));
        return null;
      }
      try {
        await ready;
        if (generation !== rootGeneration || token?.isCancellationRequested) return null;
        const open = documents.docs.filter((item) => groupOf(item) === group && inside(item.path, root))
          .map((item) => ({ file: item.path, text: item.model.getValue(), version: item.model.getVersionId() }));
        const result = await api.projectLanguage(root, doc.path, open, method,
          position && { line: position.lineNumber - 1, character: position.column - 1 });
        if (generation !== rootGeneration || token?.isCancellationRequested) return null;
        if (result?.unavailable) {
          missing.set(group, result.unavailable);
          warn(result.unavailable);
          return null;
        }
        return model.isDisposed() || version !== model.getVersionId() ? null : result;
      } catch (error) {
        if (generation === rootGeneration) warn(VK.errorMessage(error));
        return null;
      }
    }

    function schedule(doc, close = false) {
      const group = groupOf(doc);
      if (!group) return;
      if (!close && !doc.model.isDisposed()) monaco.editor.setModelMarkers(doc.model, owner, []);
      if (!inside(doc.path, explorer.root?.path)) return;
      clearTimeout(timers.get(group));
      timers.set(group, setTimeout(() => {
        timers.delete(group);
        query(doc, 'sync');
      }, 220));
    }

    explorer.on('root-changed', () => {
      rootGeneration++;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      missing.clear();
      warned.clear();
      ready = api.resetProjectLanguages().catch(() => {});
      for (const doc of documents.docs) schedule(doc);
    });
    for (const event of ['opened', 'changed', 'renamed']) documents.on(event, (doc) => schedule(doc));
    documents.on('closed', (doc) => schedule(doc, true));
    api.onLanguageDiagnostics(({ root, key, file, version, diagnostics }) => {
      if (root !== explorer.root?.path) return;
      const doc = documents.docs.find((item) => VK.samePath(item.path, file));
      if (!doc || doc.model.getVersionId() !== version) return;
      const severity = [monaco.MarkerSeverity.Error, monaco.MarkerSeverity.Warning,
        monaco.MarkerSeverity.Info, monaco.MarkerSeverity.Hint];
      monaco.editor.setModelMarkers(doc.model, owner, diagnostics.filter((item) => item.range && typeof item.message === 'string')
        .map((item) => ({
          ...range(item.range), message: item.message, source: item.source || key,
          severity: severity[item.severity - 1] ?? monaco.MarkerSeverity.Warning,
        })));
    });

    const forModel = (model, ...params) => query(documents.docs.find((item) => item.model === model), ...params);
    for (const language of Object.keys(groups)) {
      monaco.languages.registerCompletionItemProvider(language, {
        triggerCharacters: ['.', ':', '>', '<', '"', "'"],
        async provideCompletionItems(model, position, context, token) {
          const result = await forModel(model, 'completion', position, token,
            context.triggerKind === monaco.languages.CompletionTriggerKind.Invoke);
          return { suggestions: result ? completion(result, model, position) : [], incomplete: result?.isIncomplete };
        },
      });
      monaco.languages.registerHoverProvider(language, {
        provideHover: async (model, position, token) => hover(await forModel(model, 'hover', position, token)),
      });
      monaco.languages.registerSignatureHelpProvider(language, {
        signatureHelpTriggerCharacters: ['(', ','],
        provideSignatureHelp: async (model, position, token) => signatureHelp(await forModel(model, 'signatureHelp', position, token)),
      });
      monaco.languages.registerDefinitionProvider(language, {
        async provideDefinition(model, position, token) {
          const result = await forModel(model, 'definition', position, token, true);
          return result?.map((item) => ({
            uri: monaco.Uri.parse(item.uri || item.targetUri), range: range(item.range || item.targetSelectionRange),
          }));
        },
      });
    }
    monaco.editor.registerEditorOpener({
      async openCodeEditor(source, resource, selection) {
        if (source !== editor || resource.scheme !== 'file' || !inside(resource.fsPath, explorer.root?.path)) return false;
        await documents.open(resource.fsPath);
        if (selection && 'startLineNumber' in selection) {
          editor.setSelection(selection);
          editor.revealRangeInCenter(selection);
        } else if (selection) {
          editor.setPosition(selection);
          editor.revealPositionInCenter(selection);
        }
        return true;
      },
    });
  };
})();

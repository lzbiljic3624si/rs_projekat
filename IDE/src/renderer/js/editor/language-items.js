(function () {
  'use strict';
  const VK = window.RCode;
  const itemKinds = ['Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface', 'Module',
    'Property', 'Unit', 'Value', 'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference', 'Folder',
    'EnumMember', 'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter'];
  const markdown = (value) => ({ value, isTrusted: false, supportHtml: false });

  VK.languageItems = function (monaco) {
    const positionAt = ({ line, character }) => ({ lineNumber: line + 1, column: character + 1 });
    const range = ({ start, end }) => monaco.Range.fromPositions(positionAt(start), positionAt(end));
    const documentation = (content) => {
      if (!content) return undefined;
      if (typeof content === 'string') return content;
      return content.kind === 'markdown' ? markdown(content.value) : content.value;
    };
    const completion = (result, model, position) => {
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
    };

    const hover = (result) => {
      if (!result?.contents) return null;
      const contents = (Array.isArray(result.contents) ? result.contents : [result.contents]).map((content) =>
        markdown(typeof content === 'string' ? content : content.language ?
          '\u0060\u0060\u0060' + content.language + '\n' + content.value + '\n\u0060\u0060\u0060' : content.value));
      return { contents, range: result.range && range(result.range) };
    };

    const signatureHelp = (result) => {
      if (!result?.signatures?.length) return null;
      const signatures = result.signatures.map((signature) => ({
        label: signature.label, documentation: documentation(signature.documentation),
        parameters: (signature.parameters || []).map((param) => ({ label: param.label, documentation: documentation(param.documentation) })),
      }));
      return { value: { signatures, activeSignature: result.activeSignature ?? 0, activeParameter: result.activeParameter ?? 0 },
        dispose() {} };
    };
    return { range, completion, hover, signatureHelp };
  };
})();

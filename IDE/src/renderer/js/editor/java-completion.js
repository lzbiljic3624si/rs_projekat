(function (root) {
  'use strict';
  const java = typeof module === 'undefined' ? root.JavaLinter : require('../lint/java-linter');
  const { tokenize, analyze, collectVariableDeclarations, isTypeEnd, keywords } = java;

  const snippets = {
    sout: ['Ispis u konzolu', 'System.out.println($1);$0'],
    serr: ['Ispis greške', 'System.err.println($1);$0'],
    main: ['Glavna metoda', 'public static void main(String[] args) {\n\t$0\n}'],
    fori: ['For petlja sa indeksom', 'for (int ${1:i} = 0; $1 < ${2:limit}; $1++) {\n\t$0\n}'],
    foreach: ['Petlja kroz elemente', 'for (${1:var} ${2:element} : ${3:collection}) {\n\t$0\n}'],
  };

  // shortcut: Common JDK members only, use a Java language server for full type resolution.
  const types = {
    System: ['java.lang', 'out err in currentTimeMillis() nanoTime() arraycopy(src,srcPos,dest,destPos,length)'],
    Math: ['java.lang', 'PI E abs(x) max(a,b) min(a,b) pow(a,b) sqrt(x) round(x) random()'],
    String: ['java.lang', 'valueOf(value) join(delimiter,elements) format(format,args)',
      'length() isEmpty() isBlank() charAt(index) substring(start) indexOf(text) contains(text) equals(other) equalsIgnoreCase(other) startsWith(prefix) endsWith(suffix) replace(target,replacement) split(regex) strip() trim() toLowerCase() toUpperCase()'],
    StringBuilder: ['java.lang', '', 'append(value) insert(index,value) delete(start,end) length() reverse() toString()'],
    Integer: ['java.lang', 'MAX_VALUE MIN_VALUE parseInt(text) valueOf(value) compare(a,b)'],
    Double: ['java.lang', 'parseDouble(text) valueOf(value) isNaN(value) compare(a,b)'],
    Arrays: ['java.util', 'sort(array) binarySearch(array,key) copyOf(array,length) asList(items) toString(array) stream(array)'],
    Collections: ['java.util', 'sort(list) reverse(list) shuffle(list) max(collection) min(collection)'],
    List: ['java.util', 'of(elements) copyOf(collection)', 'add(value) get(index) set(index,value) remove(index) size() isEmpty() contains(value) indexOf(value) clear() sort(comparator) stream()'],
    ArrayList: ['java.util', '', '', 'List'],
    LinkedList: ['java.util', '', 'addFirst(value) addLast(value) getFirst() getLast()', 'List'],
    Map: ['java.util', 'of(key,value) copyOf(map)', 'put(key,value) get(key) getOrDefault(key,defaultValue) remove(key) containsKey(key) containsValue(value) keySet() values() entrySet() size() isEmpty() clear()'],
    HashMap: ['java.util', '', '', 'Map'],
    Set: ['java.util', 'of(elements) copyOf(collection)', 'add(value) remove(value) contains(value) size() isEmpty() clear() stream()'],
    HashSet: ['java.util', '', '', 'Set'],
    Scanner: ['java.util', '', 'next() nextLine() nextInt() nextLong() nextDouble() hasNext() hasNextLine() hasNextInt() close()'],
    Random: ['java.util', '', 'nextInt(bound) nextDouble() nextBoolean()'],
  };
  const consoleMembers = 'print(value) println(value) printf(format,args) flush()';
  const literalTypes = new Set(['string', 'textblock', 'char']);
  const wordToken = (token) => token?.type === 'identifier' || token?.type === 'keyword';

  function completeJava(source, offset) {
    const { tokens, comments, errors } = tokenize(source);
    if (comments.some((token) => token.start <= offset &&
      (offset < token.end || offset === token.end && (token.value.startsWith('//') || !token.value.endsWith('*/'))))) return [];
    const index = tokens.findLastIndex((token) => token.start < offset);
    const previous = tokens[index];
    if (previous && literalTypes.has(previous.type) && (offset < previous.end ||
      offset === previous.end && errors.some((error) => error.startLineNumber === previous.line && error.startColumn === previous.column))) return [];

    const analysis = analyze(tokens);
    const block = previous?.value === '{' ? index : analysis.blockOf[index] ?? -1;
    const scopes = new Set();
    for (let scope = block; scope !== -1; scope = analysis.blockOf[scope]) scopes.add(scope);
    const methods = [];
    const parameterBodies = new Map();
    const classes = [];
    const imports = [];
    tokens.forEach((token, index) => {
      if (token.value === 'import') {
        let end = index + 1;
        while (tokens[end] && (tokens[end].type === 'identifier' || ['.', '*'].includes(tokens[end].value))) end++;
        if (tokens[end]?.value === ';') imports.push(tokens.slice(index + 1, end).map(({ value }) => value).join(''));
      }
      if (['class', 'interface', 'enum', 'record'].includes(token.value) && tokens[index + 1]?.type === 'identifier') {
        classes.push(tokens[index + 1].value);
      }
      if (token.type !== 'identifier' || !['class', 'enum'].includes(analysis.kindOf[index]) ||
          analysis.depthOf[index] !== 0 || !isTypeEnd(tokens, index - 1) || tokens[index + 1]?.value !== '(') return;
      const close = analysis.match[index + 1];
      if (close < 0) return;
      let body = close + 1;
      if (tokens[body]?.value === 'throws') {
        while (tokens[body] && !['{', ';', '}'].includes(tokens[body].value)) body++;
      }
      if (!['{', ';'].includes(tokens[body]?.value)) return;
      methods.push({ name: token.value, block: analysis.blockOf[index], takesArguments: close > index + 2 });
      if (tokens[body].value !== '{') return;
      for (let param = index + 2; param < close; param++) parameterBodies.set(param, body);
    });
    const vars = new Map();
    for (const declaration of collectVariableDeclarations(tokens, analysis)) {
      const { nameIndex, isField } = declaration;
      const token = tokens[nameIndex];
      if (scopes.has(parameterBodies.get(nameIndex) ?? analysis.blockOf[nameIndex]) && (isField || token.end <= offset)) {
        if (!vars.has(token.value) || !isField) vars.set(token.value, declaration);
      }
    }

    const wordIndex = wordToken(previous) && previous.end >= offset ? index
      : wordToken(tokens[index + 1]) && tokens[index + 1].start === offset ? index + 1 : -1;
    const start = tokens[wordIndex]?.start ?? offset;
    const end = tokens[wordIndex]?.end ?? offset;
    const word = source.slice(start, offset);
    const beforeWord = wordIndex === index && wordIndex !== -1 ? index - 1 : index;
    const hasParens = tokens[(wordIndex === -1 ? index : wordIndex) + 1]?.value === '(';
    const suggestions = new Map();
    function suggest(label, kind, detail, insertText = label, snippet = false) {
      if (label.toLowerCase().startsWith(word.toLowerCase()) && !suggestions.has(label)) {
        suggestions.set(label, { label, kind, detail, insertText, snippet, start, end });
      }
    }
    function member(signature, detail) {
      const [name, args] = signature.replace(/\)$/, '').split('(');
      if (args === undefined) suggest(name, 'Field', detail);
      else {
        const placeholders = args ? args.split(',').map((arg, index) => '${' + (index + 1) + ':' + arg + '}').join(', ') : '';
        suggest(name, 'Method', detail + '.' + signature, hasParens ? name : name + '(' + placeholders + ')$0', !hasParens);
      }
    }
    let receiver;
    if (tokens[beforeWord]?.value === '.' && wordToken(tokens[beforeWord - 1])) {
      let first = beforeWord - 1;
      while (tokens[first - 1]?.value === '.' && wordToken(tokens[first - 2])) first -= 2;
      receiver = tokens.slice(first, beforeWord).map(({ value }) => value).join('');
    }
    if (receiver) {
      const binding = vars.get(receiver);
      const name = receiver.split('.').at(-1);
      const type = binding?.type || name;
      const entry = Object.hasOwn(types, type) ? types[type] : null;
      if (receiver === 'this') {
        for (const [name, declaration] of vars) if (declaration.isField) suggest(name, 'Field', declaration.type);
        for (const method of methods) if (scopes.has(method.block)) member(method.name + (method.takesArguments ? '(args)' : '()'), 'this');
      } else if (/^(?:java\.lang\.)?System\.(?:out|err)$/u.test(receiver) && !vars.has('System')) {
        for (const signature of consoleMembers.split(' ')) member(signature, 'PrintStream');
      } else if (type === '[]') {
        suggest('length', 'Field', 'Dužina niza');
      } else if (entry && (binding || receiver === name || receiver === entry[0] + '.' + name)) {
        const [, statics, instances, parent] = entry;
        const signatures = binding ? [instances, types[parent]?.[2]] : [statics];
        for (const signature of signatures.filter(Boolean).join(' ').split(' ').filter(Boolean)) member(signature, type);
      }
      return [...suggestions.values()];
    }
    if (!hasParens) {
      for (const [name, [detail, insertText]] of Object.entries(snippets)) suggest(name, 'Snippet', detail, insertText, true);
    }
    for (const [name, declaration] of vars) suggest(name, declaration.isField ? 'Field' : 'Variable', declaration.type);
    for (const method of methods) {
      if (scopes.has(method.block)) member(method.name + (method.takesArguments ? '(args)' : '()'), 'Java');
    }
    for (const name of classes) suggest(name, 'Class', 'Klasa iz fajla');
    for (const [name, [pkg]] of Object.entries(types)) {
      const qualified = pkg + '.' + name;
      const imported = pkg === 'java.lang' || imports.includes(qualified) || imports.includes(pkg + '.*');
      suggest(name, 'Class', qualified, imported ? name : qualified);
    }
    for (const keyword of keywords) suggest(keyword, 'Keyword', 'Java');
    return [...suggestions.values()];
  }

  function registerJavaCompletion(monaco, editor, semantic, convert) {
    return monaco.languages.registerCompletionItemProvider('java', {
      triggerCharacters: ['.'],
      async provideCompletionItems(model, position, _, token) {
        if (token.isCancellationRequested || editor.getOption(monaco.editor.EditorOption.readOnly)) return { suggestions: [] };
        const version = model.getVersionId();
        const result = await semantic(model, 'completion', position, token);
        if (token.isCancellationRequested || model.isDisposed() || model.getVersionId() !== version) return { suggestions: [] };
        // shortcut: Bound synchronous parsing time, use a Java language server for large files.
        const local = model.getValueLength() > 200_000 ? [] : completeJava(model.getValue(), model.getOffsetAt(position));
        const fallback = (result ? local.filter(({ kind }) => kind === 'Snippet') : local).map((item) => ({
          label: item.label,
          kind: monaco.languages.CompletionItemKind[item.kind],
          detail: item.detail,
          insertText: item.insertText,
          insertTextRules: item.snippet ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
          range: monaco.Range.fromPositions(model.getPositionAt(item.start), model.getPositionAt(item.end)),
        }));
        return { suggestions: [...convert(result, model, position), ...fallback], incomplete: result?.isIncomplete };
      },
    });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { completeJava };
  else root.RCode.registerJavaCompletion = registerJavaCompletion;
})(globalThis);

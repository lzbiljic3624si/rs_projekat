(function () {
  'use strict';
  const VK = window.RCode;

  VK.javaDebug = function ({ api, editor, monaco, documents, run }) {
    const marks = new WeakMap();
    const paused = editor.createDecorationsCollection();
    const active = editor.createContextKey('rcodeDebugging', false);
    editor.updateOptions({ glyphMargin: true });

    function toggle(line = editor.getPosition()?.lineNumber) {
      const doc = documents.active;
      if (!documents.isJava(doc) || doc.readOnly || !line) return;
      const ids = marks.get(doc.model) || [];
      const previous = ids.find((id) => doc.model.getDecorationRange(id)?.startLineNumber === line);
      const decoration = { range: new monaco.Range(line, 1, line, 1), options: {
        glyphMarginClassName: 'java-breakpoint',
        stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
        glyphMarginHoverMessage: { value: 'Java tačka prekida' },
      } };
      const replacement = doc.model.deltaDecorations(previous ? [previous] : [], previous ? [] : [decoration]);
      marks.set(doc.model, ids.filter((id) => id !== previous).concat(replacement));
    }
    editor.onMouseDown(({ event, target }) => {
      if (event.leftButton && target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN) toggle(target.position?.lineNumber);
    });
    run.on('state', ({ running }) => {
      active.set(running && run.mode === 'debug');
      if (!running) paused.clear();
    });
    api.onRunEvent((event) => {
      if (event.type !== 'debug-paused' || !run.running || event.runId !== run.runId) return;
      const doc = documents.find(event.file);
      if (!doc || doc.model.isDisposed()) return;
      documents.activate(doc);
      const line = Math.min(event.line, doc.model.getLineCount());
      editor.revealLineInCenter(line);
      paused.set([{ range: new monaco.Range(line, 1, line, 1),
        options: { isWholeLine: true, className: 'java-debug-line' } }]);
    });
    return {
      toggle,
      start() {
        const model = documents.active?.model;
        const lines = (marks.get(model) || []).map((id) => model.getDecorationRange(id)?.startLineNumber).filter(Boolean);
        return run.start('debug', lines);
      },
      command(command) {
        paused.clear();
        run.debugCommand(command);
      },
    };
  };
})();

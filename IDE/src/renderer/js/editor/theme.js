/**
 * ============================================================================
 *  theme.js — Monaco tema "VimKod Gruvbox"
 * ============================================================================
 *  Monaco boji kod na osnovu TOKENA koje pravi njegov tokenizer (Monarch).
 *  Za Javu tokeni izgledaju ovako: 'keyword.public', 'keyword.int',
 *  'string', 'number', 'comment', 'comment.doc', 'annotation', 'delimiter'...
 *  Pravilo teme za 'keyword' važi za SVE ključne reči, a pravilo za
 *  'keyword.int' samo za int — pa možemo da obojimo grupe različito,
 *  kao što radi originalna Gruvbox tema u Vim-u.
 *
 *  Boje su iste kao CSS promenljive u css/app.css.
 */
(function () {
  'use strict';
  const VK = (window.VimKod = window.VimKod || {});

  const C = {
    bgHard: '1d2021', bg: '282828', bgSoft: '32302f', bg1: '3c3836', bg2: '504945', bg3: '665c54',
    fg: 'ebdbb2', fg2: 'd5c4a1', fg4: 'a89984', gray: '928374',
    red: 'fb4934', green: 'b8bb26', yellow: 'fabd2f', blue: '83a598', purple: 'd3869b', aqua: '8ec07c', orange: 'fe8019',
  };

  const group = (words, style) => words.map((w) => ({ token: `keyword.${w}`, ...style }));

  VK.theme = {
    name: 'vimkod-gruvbox',

    register(monaco) {
      monaco.editor.defineTheme(this.name, {
        base: 'vs-dark', // nasleđujemo tamnu temu i menjamo samo ono što navedemo
        inherit: true,
        rules: [
          { token: '', foreground: C.fg },
          { token: 'keyword', foreground: C.red }, // if, for, return, new...
          ...group(['public', 'private', 'protected', 'static', 'final', 'abstract', 'synchronized', 'volatile', 'transient', 'native', 'default', 'sealed', 'non-sealed'], { foreground: C.orange }),
          ...group(['int', 'long', 'short', 'byte', 'char', 'boolean', 'float', 'double', 'void', 'var'], { foreground: C.yellow }),
          ...group(['class', 'interface', 'enum', 'record', 'extends', 'implements', 'package', 'import', 'permits'], { foreground: C.aqua }),
          ...group(['true', 'false', 'null'], { foreground: C.purple }),
          ...group(['this', 'super'], { foreground: C.blue }),
          { token: 'identifier', foreground: C.fg },
          { token: 'type', foreground: C.yellow },
          { token: 'annotation', foreground: C.aqua, fontStyle: 'italic' },
          { token: 'number', foreground: C.purple },
          { token: 'string', foreground: C.green },
          { token: 'string.escape', foreground: C.orange },
          { token: 'string.invalid', foreground: C.red, fontStyle: 'underline' },
          { token: 'comment', foreground: C.gray, fontStyle: 'italic' },
          { token: 'comment.doc', foreground: C.gray, fontStyle: 'italic' },
          { token: 'delimiter', foreground: C.fg4 },
          { token: 'operator', foreground: C.fg4 },
        ],
        colors: {
          'editor.background': `#${C.bg}`,
          'editor.foreground': `#${C.fg}`,
          'editorLineNumber.foreground': `#${C.bg3}`,
          'editorLineNumber.activeForeground': `#${C.yellow}`,
          'editorCursor.foreground': `#${C.fg}`,
          'editor.selectionBackground': `#${C.bg2}`,
          'editor.inactiveSelectionBackground': `#${C.bg1}`,
          'editor.lineHighlightBackground': `#${C.bgSoft}`,
          'editor.lineHighlightBorder': `#${C.bgSoft}`,
          'editorWhitespace.foreground': `#${C.bg2}`,
          'editorIndentGuide.background1': `#${C.bg1}`,
          'editorIndentGuide.activeBackground1': `#${C.bg3}`,
          'editorRuler.foreground': `#${C.bg1}`,
          'editorBracketMatch.background': `#${C.bg2}`,
          'editorBracketMatch.border': `#${C.gray}`,
          'editorError.foreground': `#${C.red}`,
          'editorWarning.foreground': `#${C.yellow}`,
          'editorInfo.foreground': `#${C.blue}`,
          'editorGutter.background': `#${C.bg}`,
          'editorWidget.background': `#${C.bgHard}`,
          'editorWidget.border': `#${C.bg2}`,
          'editorSuggestWidget.background': `#${C.bgHard}`,
          'editorSuggestWidget.selectedBackground': `#${C.bg1}`,
          'editorHoverWidget.background': `#${C.bgHard}`,
          'editorHoverWidget.border': `#${C.bg2}`,
          'quickInput.background': `#${C.bgHard}`,
          'quickInputList.focusBackground': `#${C.bg1}`,
          'list.hoverBackground': `#${C.bgSoft}`,
          'minimap.background': `#${C.bg}`,
          'scrollbarSlider.background': `#${C.bg2}88`,
          'scrollbarSlider.hoverBackground': `#${C.bg3}aa`,
          'focusBorder': `#${C.bg3}`,
        },
      });
    },
  };
})();

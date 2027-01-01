// What the code editor asks of LNReader's own libraries: colours, LNReader's beautifier, and the faults Hermes finds.
// The page runs this in a worker, because Android's WebView compiles WebAssembly at once only there.
import { refractor } from 'refractor/core';
import css from 'refractor/css';
import js from 'refractor/javascript';
import dark from 'react-syntax-highlighter/dist/esm/styles/prism/material-dark';
import light from 'react-syntax-highlighter/dist/esm/styles/prism/material-light';
import { formatSnippet } from '../../../../../src/screens/settings/SettingsCustomCodeScreen/formatSnippet';
import hermes from 'hermes-parser/dist/HermesParserWASM.js';

refractor.register(js);
refractor.register(css);

const CACHED = 2000;
const cache = new Map();
const bytes = text => new TextEncoder().encode(text).length;

/**
 * The coloured runs of one line, as UTF-8 places and a colour, with nested tokens in their parent's colour. Text that
 * is no token has no colour: it is written in the editor's own.
 */
function runs(line, lang, sheet) {
  const base =
    sheet['code[class*="language-"]']?.color ??
    sheet['pre[class*="language-"]']?.color ??
    '#abb2bf';
  const out = [];
  let at = 0;
  const walk = (nodes, color) => {
    for (const node of nodes) {
      if (node.children?.length) {
        let own = color ?? base;
        for (const name of node.properties?.className ?? []) {
          own = sheet[name]?.color ?? own;
        }
        walk(node.children, own);
      }
      if (node.value != null) {
        const size = bytes(String(node.value));
        const last = out.at(-1);
        if (last && last[2] === color) last[1] += size;
        else out.push([at, at + size, color]);
        at += size;
      }
    }
  };
  try {
    walk(
      refractor.highlight(line, lang === 'js' ? 'javascript' : 'css').children,
      null,
    );
  } catch {
    return [[0, bytes(line), null]];
  }
  return out;
}

/** One entry per line of `code`: its runs. */
export function highlight(code, lang, isDark) {
  return code.split('\n').map(whole => {
    const line = whole.replace(/\r$/, '');
    const key = `${isDark ? 'd' : 'l'}:${lang}:${line}`;
    let found = cache.get(key);
    if (found) cache.delete(key);
    else found = runs(line, lang, isDark ? dark : light);
    cache.set(key, found);
    if (cache.size > CACHED) cache.delete(cache.keys().next().value);
    return found;
  });
}

export const beautify = formatSnippet;

let parser;
/**
 * What Hermes, the engine of LNReader, says of `new Function(code)`, or "". Hermes puts its head on the code's first
 * line, as `createDynamicFunction` in its JSLibInternal.cpp does, so columns there count that head too. The package's build of its parser also takes JSX and types, and leaves patterns alone; what only the browser's
 * own engine refuses is told in that engine's words.
 */
export function check(code) {
  // The parser's loader is made for Node: it reads its program's name and unpacks its base64 with Node's own objects.
  globalThis.process ??= { argv: [] };
  globalThis.Buffer ??= {
    from: text => Uint8Array.from(atob(text), c => c.charCodeAt(0)),
  };
  parser ??= hermes({
    quit(_, thrown) {
      throw thrown;
    },
  });
  const source = new TextEncoder().encode(`(function (){${code}\n})`);
  const at = parser._malloc(source.length + 1);
  parser.HEAP8.set(source, at);
  parser.HEAP8[at + source.length] = 0;
  const call = (name, kind, ...more) =>
    parser.ccall(
      name,
      kind,
      more.map(() => 'number'),
      more,
    );
  const result = call(
    'hermesParse',
    'number',
    at,
    source.length + 1,
    1,
    0,
    0,
    0,
    0,
    0,
  );
  try {
    const why = call('hermesParseResult_getError', 'string', result);
    if (why) {
      const line = call('hermesParseResult_getErrorLine', 'number', result);
      const column = call('hermesParseResult_getErrorColumn', 'number', result);
      const told = why.split('\n')[0].replace(/ \(\d+:\d+\)$/, '');
      return `${line}:${column + 1}:${told}`;
    }
  } finally {
    call('hermesParseResult_free', 'void', result);
    parser._free(at);
  }
  try {
    new Function(code);
    return '';
  } catch (e) {
    return e.message;
  }
}

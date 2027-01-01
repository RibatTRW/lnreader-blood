// Asks the bundled tools of the code editor what LNReader's own code and engine answer to the same code:
//   node blood/parts/reader_settings/tools/code/compare.mjs
// The source of each check is the ask that "all the functions work correctly", one to one with LNReader: the editor's
// colours, its beautifier and the fault it shows. Run it from the repository's root after `pnpm install`.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const here = import.meta.dirname;
const root = resolve(here, '../../../../..');
const screens = join(root, 'src/screens/settings/SettingsCustomCodeScreen');

// The app runs the bundle in a WebView's worker, which has none of Node's objects.
const said = [];
const worker = {
  TextEncoder,
  TextDecoder,
  atob,
  WebAssembly,
  postMessage: x => said.push(x),
};
worker.self = worker;
vm.createContext(worker);
vm.runInContext(
  readFileSync(join(here, '../../shell/assets/code_tools.txt'), 'utf8'),
  worker,
);
const ask = (kind, ...args) => {
  worker.onmessage({ data: { id: 1, kind, args } });
  const { out, failed } = said.pop();
  return failed === undefined ? out : { failed: true };
};

// The editor colours its lines in functions of one file, which it keeps to itself.
const editor = readFileSync(
  join(screens, 'Components/SimpleCodeEditor.tsx'),
  'utf8',
);
const coloured = /const LANG_MAP = [^]*?\n}[^]*?(?=function shallowEqual)/.exec(
  editor,
)[0];
const folder = mkdtempSync(join(root, 'node_modules/.code-'));
let original;
let hermes;
try {
  await build({
    stdin: {
      resolveDir: join(screens, 'Components'),
      loader: 'tsx',
      contents: `
        import { refractor } from 'refractor/core';
        import css from 'refractor/css';
        import js from 'refractor/javascript';
        import materialDark from 'react-syntax-highlighter/dist/esm/styles/prism/material-dark';
        import materialLight from 'react-syntax-highlighter/dist/esm/styles/prism/material-light';
        export { formatSnippet } from '../formatSnippet';
        refractor.register(js);
        refractor.register(css);
        const Text = 'text';
        const React = { createElement: (_, props, ...children) => ({ props, children }), Fragment: 'all' };
        ${coloured}
        export { highlightLine };`,
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: join(folder, 'original.cjs'),
    logLevel: 'error',
  });
  original = createRequire(import.meta.url)(join(folder, 'original.cjs'));
  const compiler = join(
    dirname(
      createRequire(join(root, 'package.json')).resolve(
        'hermes-compiler/package.json',
      ),
    ),
    'hermesc/linux64-bin/hermesc',
  );
  hermes = code => {
    const file = join(folder, 'code.js');
    writeFileSync(file, `(function (){${code}\n})`);
    try {
      execFileSync(
        compiler,
        ['-O0', '-emit-binary', '-out', join(folder, 'code.hbc'), file],
        { stdio: 'pipe' },
      );
      return '';
    } catch (e) {
      const [, line, column, words] = /:(\d+):(\d+): error: (.*)/.exec(
        String(e.stderr),
      );
      return `${line}:${column}:${words}`;
    }
  };

  let wrong = 0;
  let seen = 0;
  const same = (what, want, got) => {
    seen += 1;
    const [a, b] = [JSON.stringify(want), JSON.stringify(got)];
    if (a === b) return;
    wrong += 1;
    process.stdout.write(`${what}\n  LNReader: ${a}\n  Blood:    ${b}\n`);
  };

  /** Runs of one colour as UTF-8 places, from the elements LNReader makes. */
  const flat = made => {
    const out = [];
    let at = 0;
    const walk = (node, color) => {
      if (Array.isArray(node)) {
        node.forEach(n => walk(n, color));
      } else if (node?.props !== undefined) {
        walk(node.children, node.props?.style?.color ?? color);
      } else if (node != null) {
        const size = Buffer.byteLength(String(node));
        const last = out.at(-1);
        if (last && last[2] === color) last[1] += size;
        else out.push([at, at + size, color]);
        at += size;
      }
    };
    walk(made, null);
    return out;
  };

  const css = [
    '/* Wide margins */\n#LNReader-chapter p {\n  margin: 0 2em !important;\n  color: var(--theme-primary, #ff00AA);\n}',
    '@media (min-width: 600px) { p::first-letter{font-size:2em} }\n@import url("x.css");',
    'p{color:red;margin:0}a:hover>b{content:"é 漢字 😀"}\r\n.a{}',
    'p { color: ',
  ];
  const js = [
    "// Greets\nconst name = 'Ünï 漢 😀';\nhtml = html.replace(/no+/gi, `yes ${name.length + 1} times`);",
    'document.querySelectorAll("p").forEach((p, i) => { if (i % 2 === 0) p.style.color = null; });',
    'async function a(){for await(const x of y){console.log(x?.z??1_000n)}}\nclass B extends A{#c=1;static d(){return this.#c}}',
    'if(sourceId==42){alert("hi")}else{let {a,...rest}=novelName}',
    'let a = ;',
    'function (',
    "var s = 'open",
    'const a = 1; const a = 2;',
    '}',
    'return 1',
    'a b',
    'await x',
    'let x = { a: 1, ',
    'x = `a ${',
    '/* open',
    'for (;;',
    'var 1a = 2;',
    '',
  ];
  // Read off the editor's page in LNReader on Android, which adds the two lines it shows above the code.
  same(
    'the line of a fault',
    '2:9:invalid expression',
    ask('check', 'let a = 1;\nlet b = = 2;'),
  );
  for (const [lang, all] of [
    ['css', css],
    ['js', js],
  ]) {
    for (const code of all) {
      let pretty;
      try {
        pretty = original.formatSnippet(code, lang);
      } catch {
        pretty = { failed: true };
      }
      same(`beautify ${code}`, pretty, ask('beautify', code, lang));
      if (lang === 'js') {
        same(`check ${code}`, hermes(code), ask('check', code));
      }
      for (const dark of [false, true]) {
        // The editor cuts its text at every kind of line end.
        const lines = code.split(/\r?\n/);
        same(
          `colours ${dark} ${code}`,
          lines.map(x =>
            x ? flat(original.highlightLine(x, lang, dark)) : [],
          ),
          ask('highlight', code, lang, dark),
        );
      }
    }
  }
  process.stdout.write(`${seen} answers compared, ${wrong} differ\n`);
  if (wrong || !seen) process.exitCode = 1;
} finally {
  rmSync(folder, { recursive: true });
}

// Writes entities.blood from the entity table of the `entities` package that LNReader's sanitizer decodes with:
//   node blood/parts/reader/tools/import_entities.mjs
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = createRequire(import.meta.url);
const parser = createRequire(
  createRequire(here.resolve('sanitize-html')).resolve('htmlparser2'),
);
const decode = parser.resolve('entities/decode');
const table = pathToFileURL(
  join(dirname(decode), 'generated', 'decode-data-html.js'),
);
const { htmlDecodeTree } = await import(table.href);
const rows = [];
for (let i = 0; i < htmlDecodeTree.length; i += 20) {
  rows.push(`    ${[...htmlDecodeTree.slice(i, i + 20)].join(', ')},`);
}
writeFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'entities.blood'),
  `/// The names HTML has for characters, as the tree that \`entities\` walks. Written by tools/import_entities.mjs. Do not edit.
namespace reader

const NAMES: [u16; ${htmlDecodeTree.length}] = [
${rows.join('\n')}
]
`,
);

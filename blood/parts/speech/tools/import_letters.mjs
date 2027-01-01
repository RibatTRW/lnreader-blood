// Writes letters.blood: the classes of characters that LNReader's rules for spoken text ask for.
//   node blood/parts/speech/tools/import_letters.mjs
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function table(name, what, pattern) {
  const ends = [];
  for (let c = 0; c <= 0x110000; c += 1) {
    const surrogate = c >= 0xd800 && c < 0xe000;
    const inside =
      c < 0x110000 && !surrogate && pattern.test(String.fromCodePoint(c));
    if (inside !== (ends.length % 2 === 1)) ends.push(c);
  }
  const rows = [];
  for (let i = 0; i < ends.length; i += 16) {
    rows.push(`    ${ends.slice(i, i + 16).join(', ')},`);
  }
  return `/// ${what}\nconst ${name}: [u32; ${ends.length}] = [\n${rows.join('\n')}\n]\n`;
}

writeFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', 'letters.blood'),
  `/// Classes of characters, each as the first of every run and the one after its end, in turn. Unicode
/// ${process.versions.unicode}, written by tools/import_letters.mjs. Do not edit.
namespace speech

${[
  table('LETTERS', 'Letters and numbers.', /[\p{L}\p{N}]/u),
  table('DIGITS', 'Decimal digits.', /\p{Nd}/u),
  table('BRACKETS', 'Opening and closing brackets.', /[\p{Ps}\p{Pe}]/u),
].join('\n')}`,
);

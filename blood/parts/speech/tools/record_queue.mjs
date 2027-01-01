// Records what LNReader speaks of chapters, as lines of HTML and the paragraphs of it, and of text and what is
// left of it to speak:
//   node blood/parts/speech/tools/record_queue.mjs > blood/parts/speech/fixtures/queues.jsonl
// With a count and a seed it makes up that many chapters and texts instead, for the tests' LNB_QUEUES:
//   node blood/parts/speech/tools/record_queue.mjs 20000 1 > made-up.jsonl
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const original = '../../../../src/screens/reader/utils/';
const { buildTtsQueueFromHtml, normalizeTtsText, ttsQueueProgress } =
  await import(new URL(`${original}ttsQueue.ts`, import.meta.url).href);

const sanitizeHtml = createRequire(import.meta.url)('sanitize-html');
console.warn = () => {};
const source = readFileSync(
  new URL(`${original}sanitizeChapterText.ts`, import.meta.url),
  'utf8',
);
const options = /const sanitizeOptions[^=]*= (\{[^]*?\n\});/.exec(source)[1];
const read = new Function('sanitizeHtml', `return ${options};`)(sanitizeHtml);

const page = name =>
  readFileSync(
    new URL(`../../../measure/fixture_pages/${name}.html`, import.meta.url),
    'utf8',
  );

const chapters = [
  page('chapter_en'),
  page('chapter_ar'),
  '<h1>अध्याय १</h1><p>उसने कहा। «फिर» वह चला गया।</p><p>क्या यह सच है? हाँ।</p>',
  '<p dir="rtl">هل وصلت؟ <b>نعم</b>، وصلت؛ أخيرًا.</p><p dir="rtl">שלום <i>עולם</i>.</p>',
  '<h1>第一章</h1><p>「开始」她说。</p><p>。。。</p><p>——</p><p>———</p>',
  'loose text<br>second line',
  'loose text<p>a paragraph</p>more loose text',
  '<div><p>One<br>Two<br/>Three<hr>after</div><div>  </div><p>&nbsp;</p><p>* * *</p><p>***</p><p>-----</p>',
  '<div>Text beside <div>a block</div> is left out</div>',
  '<p>One <span>two <b>three</b></span><mark>four</mark> <u>five</u></p><p>six <span><u>seven</u></span></p>',
  '<p><b>Bold <div>block</div> after</b> tail</p><p>next <i>and</p><p>still</i> here</p>',
  '<ul><li>one<li>two<ul><li>three</ul></ul><dl><dt>term<dd>meaning</dl>',
  '<table><caption>Status</caption>lost<tr><td>Name<td>Rank<tr><th>Ada<th><p>S</table>after',
  '<table><tbody><tr><td><b>HP</td><td>120</b></td></tr></tbody></table>',
  '<a href="#1">note<a href="#2">other</a></a><p><a href="#3">third</p><p>fourth</a>',
  '<h2>Title <small>small</small></h2><pre>\n kept\n lines</pre><blockquote>quote</blockquote>',
  '<svg><title>drawing</title><g><text>words</text></g></svg><p>after <svg><b>out</b></svg></p>',
  '<math><mi>x</mi><mo>=</mo><mn>1</mn></math><ruby>漢<rp>(</rp><rt>kan</rt><rp>)</rp></ruby>',
  '<style>p { color: red }</style><title>A &amp; B</title><p>x &lt;y&gt; &#8220;z&#8221;</p>',
  '<p>a<!-- remark -->b</p><p>c</p></div><p>outside</p>',
  '',
];
const texts = [
  'Hello...   world!!',
  '“Quoted line” [note] (paren) *italic*',
  '---',
  '— — —',
  '– –',
  'هذه فقرة تجريبية، هل تظهر علامة الاستفهام؟',
  'Hindi sentence with danda। Next sentence.',
  '🎉 Emoji line 🚀',
  '<System notice> <<Level up>> a<b and b>a -> <a -> b> <=>',
  '<word>s and x<word> <one> two> <three',
  '5*3 = 15, *5, 5*, x*y ٣*٤',
  '👩‍🚀 ❤️ ♀ ☆彡 ✓ ✔ ❌ №1 →',
  '1.5 , 3:4;ok?!yes',
  '"\'quotes\'" and “‘more’”',
  '【Skill】「said」『inner』«fr» ‹x› |bar| _under_ † ‡ ¶ § •',
  '\u00a0\u3000\ufeffblank\u2003\u2028lines\u200b',
  '1⃣ ©️ ™ ®️ 🇮🇳 𝔄*𝔅 𝟛*𝟜',
];

/** Small and repeatable: the same seed makes the same chapters on every computer. */
const random = seed => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// The sanitizer's own tags, the common ones more often, and some that only a person's replacements could write.
const tags = [
  ...'p p p p div div span span b i em strong a br br h1 h2 ul ol li li table tr td th'.split(
    ' ',
  ),
  ...read.allowedTags.filter(tag => typeof tag === 'string'),
  ...'font nobr center big tt image input embed param noscript iframe xmp'.split(
    ' ',
  ),
];
const bits =
  '... .. . , ! ? ; : * - -- — – = < > << >> [ ] ( ) 「 」 “ ” \' " ’ | _ • ★ ♥ ❤️ 🎉 👩‍🚀 ♀ 5 ٣ a Word है। ؟ 第 ‍ ️ … « » ™ 𝔄'.split(
    ' ',
  );

function* madeUp(count, seed) {
  const next = random(seed);
  const pick = all => all[Math.floor(next() * all.length)];
  const text = () => {
    let out = '';
    for (let n = Math.floor(next() * 12); n >= 0; n -= 1) {
      out += pick(bits) + (next() < 0.4 ? ' ' : next() < 0.1 ? '\n\u00a0' : '');
    }
    return out;
  };
  for (let i = 0; i < count; i += 1) {
    let html = '';
    for (let n = 1 + Math.floor(next() * 24); n > 0; n -= 1) {
      const roll = next();
      const marks =
        next() < 0.15
          ? pick([
              ' class="x"',
              ' id=a',
              ' color=red',
              ' class=y id=b',
              ' id=b class="y"',
            ])
          : '';
      if (roll < 0.42)
        html += `<${pick(tags)}${marks}${next() < 0.05 ? '/' : ''}>`;
      else if (roll < 0.72) html += `</${pick(tags)}>`;
      else if (roll < 0.74)
        html += pick([
          '<!-- r -->',
          '<!x>',
          '<?y>',
          '<!doctype html>',
          '</>',
          '</ z>',
          '<',
          '< b',
        ]);
      else if (roll < 0.82) html += pick([' ', '\n', '&nbsp;', '&#32;']);
      else
        html += text()
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
    }
    yield { html: next() < 0.6 ? sanitizeHtml(html, read) : html };
    yield { text: text() };
  }
}

const [count, seed] = process.argv.slice(2).map(Number);
const all = count
  ? madeUp(count, seed || 1)
  : [...chapters.map(html => ({ html })), ...texts.map(text => ({ text }))];
for (const one of all) {
  let line = { ...one, tidy: normalizeTtsText(one.text ?? '') };
  if (one.html !== undefined) {
    const queue = buildTtsQueueFromHtml(one.html);
    line = {
      html: one.html,
      queue,
      progress: queue.map((_, i) => ttsQueueProgress(queue, i)),
    };
  }
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

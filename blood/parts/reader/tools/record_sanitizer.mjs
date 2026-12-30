// Records what LNReader's own sanitizer leaves of chapters, as pairs of HTML before and after:
//   node blood/parts/reader/tools/record_sanitizer.mjs > blood/parts/reader/fixtures/sanitized.jsonl
// With a count and a seed it makes up that many chapters instead, for the test's LNB_SANITIZED:
//   node blood/parts/reader/tools/record_sanitizer.mjs 20000 1 > made-up.jsonl
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const here = createRequire(import.meta.url);
const sanitizeHtml = here('sanitize-html');
console.warn = () => {};
console.log = () => {};

const source = readFileSync(
  new URL(
    '../../../../src/screens/reader/utils/sanitizeChapterText.ts',
    import.meta.url,
  ),
  'utf8',
);
const options = /const sanitizeOptions[^=]*= (\{[^]*?\n\});/.exec(source)[1];
const read = new Function('sanitizeHtml', `return ${options};`)(sanitizeHtml);

const chapters = [
  '<h1>Chapter 1 &#8212; The Gate</h1>\n<p>He said &ldquo;no&rdquo; &amp; left&hellip;</p><p>&nbsp;</p>',
  '<div class="text-left"><p style="text-align:center">***</p><p>One<br>Two<br/>Three<hr></div>',
  '<p>No end tags<p>second<ul><li>one<li>two</ul>tail',
  '<p dir="rtl" lang="ar">مرحبا بالعالم &quot;اقتباس&quot;</p><p dir="rtl">שלום &#x5e2;&#1493;&#1500;&#1501;</p>',
  '<p>第一章 “开始” 😀 &#x1F600; &#128512;</p>',
  '<ruby>漢<rp>(</rp><rt>kan<rt>ji<rp>)</rp></ruby>',
  '<img src="https://example.org/a.jpg" alt="" onerror="alert(1)" width=300 loading=lazy><img src="javascript:alert(1)" alt="x">',
  '<img src="data:image/png;base64,iVBORw0KGgo=" title="a &quot;b&quot; <c>">',
  '<img srcset="a.jpg 1x, b.jpg 2x, javascript:x 3x, c.jpg 100w 50h, d.jpg 1.50x, e.jpg -1x, f.jpg 0w">',
  '<img srcset=", ,"><img srcset="one.jpg, two.jpg 1e3x"><img srcset="x.jpg (a b, c) 2x, y.jpg">',
  '<a href="HTTP://example.org/?a=1&b=2&copy=3&copy;" target=_blank rel=nofollow name>link</a>',
  '<a href=" java\nscript:alert(1)">a</a><a href="java<!-- x -->script:alert(1)">b</a><a href="//cdn.example.org/x">c</a><a href="mailto:a@example.org">d</a><a href="file:///sdcard/x">e</a>',
  '<script>if (a < b && c) { document.write("<p>x</p>"); }</script>after',
  '<style>p > b { color: red } a::before { content: "</p>" }</style><p>x</p>',
  '<svg viewBox="0 0 10 10" width="10" height="10" xmlns="http://www.w3.org/2000/svg"><style>a<b</style><path d="M0 0"/><title>t &lt; u</title><foreignObject><p>in</p></foreignObject></svg>',
  '<math><mi>x</mi><mo>&lt;</mo><annotation-xml><style><img src=x></style></annotation-xml></math>',
  '<table border=1><tr><td colspan=2 bgcolor=red>a<td>b<tr><th scope=col>c</table>',
  '<iframe src="https://example.org"><p>inner <b>markup</b></p><iframe>deeper</iframe></iframe>after',
  '<textarea><b>gone</b></textarea><select><option>gone too</option></select><xmp><b>x</b></xmp><noscript><img src=n.jpg></noscript>',
  '<!-- comment --><!DOCTYPE html><html lang=en><head><meta charset=utf-8><link rel=stylesheet href="a.css"><title>A &amp; <b></title></head><body class="x" onload="y()">b</body></html>',
  '<meta http-equiv=refresh content="0;url=javascript:alert(1)"><meta http-equiv="Refresh" content="5; URL=\'https://example.org\'"><meta name=a content="b">',
  '<![CDATA[ <p>x</p> ]]><!--> visible --><!---> also --><!-- a --!> b <!-- unfinished <p>',
  '<audio controls src="a.mp3"></audio><video src="b.mp4" poster="c.jpg" autoplay><source src="d.webm" type="video/webm"></video>',
  '<details open><summary>s</summary>d</details><ol reversed start=3 type=a><li value=5>x</ol>',
  '<div data-x="1" data-=2 DATA-Y=3 epub:type="z" role aria-label="" style="x" id="" class="">x</div>',
  '<object data="x"><embed src=y></object><button onclick=z>press</button><form><form><input value=v></form>t</form>',
  '&notit; &notin; &not; &ampamp &AMP &lt &gt; &bogus; &#0; &#128; &#xD800; &#x110000; &#; &#x; & &;',
  '<a href="?a&not=1&notx&lt;&amp&para">x</a><a title=&quot;q&quot;>y</a>',
  '</p></br></div>text</b><b><i>x</b>y</i>z',
  'a < b <3 <- </ x> </> <?xml ?> <1> < <b',
  'end <b class="x',
  'end </b x',
  'end <br /',
  '<ref href="note1">1</ref><q cite="javascript:x">q</q><del cite="http://a" datetime=2020>d</del>',
  '<image src=x.jpg><plaintext><b>all text',
  '<p data-a<b=1 data-=x =y=z>x</p><img data-a<b>',
  '<p>a\u0000b\u2028c</p><p data-\u2028x=1>d</p>',
  '',
  '   ',
];

/** Small and repeatable: the same seed makes the same chapters on every computer. */
const random = seed => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const tags =
  'p b i a div span img br hr svg math title style script textarea xmp iframe noembed noframes option select table tr td th tbody thead li ul ol form foreignObject desc mi annotation-xml textPath image input object ref h1 h2 rt rp dd dt video source meta link body head html details plaintext noscript'.split(
    ' ',
  );
const names =
  'href src srcset alt class id title data-a data- width style onclick cite name content http-equiv type start value xmlns viewBox lang role target'.split(
    ' ',
  );
const bits =
  'a b x 1 0 é 漢 😀 & < > " \' / = ; # ! ? - -- --> --!> <!-- <! <? </ [ ] ]]> <![CDATA[ &amp; &lt &lt; &copy &copy= &notit; &notin; &#60; &#x3c; &#x3C &hellip; &Afr; &NotEqualTilde; &ngE; &fjlig; ( ) , : . javascript: data: http: //x url= refresh 100w 2x 1.5x 0; \n \t'.split(
    ' ',
  );

function* made(count, seed) {
  const next = random(seed);
  const pick = all => all[Math.floor(next() * all.length)];
  const run = most => {
    let out = '';
    for (let n = Math.floor(next() * most); n > 0; n--) {
      out += pick(bits) + (next() < 0.2 ? ' ' : '');
    }
    return out;
  };
  const tag = () =>
    next() < 0.1
      ? pick(tags).toUpperCase()
      : next() < 0.03
        ? pick(tags).slice(0, 3)
        : pick(tags);
  const attribute = () => {
    const quote = pick(['"', "'", '', '"']);
    const said =
      next() < 0.15 ? '' : `=${quote}${run(5)}${next() < 0.97 ? quote : ''}`;
    return ` ${pick(names)}${said}`;
  };
  for (let i = 0; i < count; i++) {
    let html = '';
    for (let n = 1 + Math.floor(next() * 12); n > 0; n--) {
      const kind = next();
      if (kind < 0.45) {
        html += `<${tag()}`;
        while (next() < 0.4) html += attribute();
        html += next() < 0.12 ? pick(['/>', ' / >', '/', '']) : '>';
      } else if (kind < 0.7)
        html += `</${tag()}${next() < 0.05 ? run(3) : ''}>`;
      else html += run(6);
    }
    yield html;
  }
}

const [count, seed] = process.argv.slice(2).map(Number);
for (const html of count ? made(count, seed || 1) : chapters) {
  process.stdout.write(
    `${JSON.stringify({ html, kept: sanitizeHtml(html, read) })}\n`,
  );
}

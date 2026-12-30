// Asks LNReader's own code and this part the same questions and prints every answer that differs.
//
// usage: HERMES=<program> node compare.mjs [i18n folder]     after `pnpm install` in the repository's root
//
// HERMES is the `hermes` program from https://github.com/facebook/hermes/releases (hermes-cli-linux).
// LNReader's modules run in it as they are, because it is LNReader's engine: Node reads other dates and
// keeps other time zones. Only Android's side is replaced, in compare/questions.js.
// The folder is ../../../../src/i18n when absent. Give a changed copy after import_strings.py has read it,
// to prove an update from Crowdin.
import { execFileSync, spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const blood = fileURLToPath(new URL('../../../', import.meta.url));
const root = resolve(blood, '..');
const part = join(blood, 'parts/words');
const i18n = resolve(process.argv[2] ?? join(root, 'src/i18n'));
const zones = [
  'UTC',
  'Asia/Singapore',
  'America/New_York',
  'Asia/Kathmandu',
  'Australia/Lord_Howe',
  'Pacific/Apia',
  // These changed their standard time in years LNReader still shows.
  'Europe/Istanbul',
  'Asia/Almaty',
  'Europe/Dublin',
];
// Android's side, which compare/questions.js replaces.
const android = ['@utils/mmkv/mmkv', '@utils/showToast', 'expo-localization'];
if (!process.env.HERMES) throw new Error('name the hermes program in HERMES');

/** Builds the part as a program of its own, without the file that speaks to Java. */
function port(work) {
  const at = join(work, 'words');
  cpSync(join(part, 'tools/compare'), at, { recursive: true });
  cpSync(join(part, 'c'), join(at, 'c'), { recursive: true });
  for (const name of readdirSync(part)) {
    if (
      name.endsWith('.blood') &&
      !['package.blood', 'words.blood'].includes(name)
    ) {
      cpSync(join(part, name), join(at, name));
    }
  }
  const workspace = readFileSync(join(blood, 'workspace.blood'), 'utf8');
  writeFileSync(
    join(work, 'workspace.blood'),
    `Workspace {\n    ${workspace.match(/toolchain: .*/)[0]}\n    members: ["words"]\n}\n`,
  );
  const program = join(work, 'compare');
  execFileSync(
    process.env.BLOOD ?? 'blood',
    ['build', 'words.main', '--release', '-o', program],
    { cwd: work, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  return program;
}

/** One script with LNReader's modules, everything they load, and the questions. */
function bundle() {
  const babel = createRequire(join(root, 'package.json'))('@babel/core');
  const modules = [];
  const known = new Map();
  const compiled = path =>
    babel.transformSync(readFileSync(path, 'utf8'), {
      filename: path,
      babelrc: false,
      configFile: false,
      compact: true,
      sourceType: 'unambiguous',
      presets: [
        [
          join(root, 'node_modules/@react-native/babel-preset'),
          // The hermes program is older than the engine on a phone and has no classes.
          { unstable_transformProfile: 'default', enableBabelRuntime: false },
        ],
      ],
    }).code;
  const find = (name, from) => {
    if (android.includes(name) || isBuiltin(name)) return null;
    if (name.startsWith('@i18n/')) {
      name = join(i18n, name.slice(6));
    } else if (/^@(utils|plugins)\//.test(name)) {
      name = join(root, 'src', name.slice(1));
    } else if (name.startsWith('.')) {
      name = resolve(dirname(from), name);
    }
    for (const end of ['.ts', '/index.ts']) {
      if (existsSync(name + end)) return name + end;
    }
    // A changed copy of src/i18n can lie outside the repository, where no package is installed.
    const near = from.startsWith(i18n) ? join(root, 'package.json') : from;
    return createRequire(near).resolve(name);
  };
  const add = path => {
    if (known.has(path)) return known.get(path);
    const id = modules.length;
    known.set(path, id);
    modules.push('');
    if (path.endsWith('.json')) {
      modules[id] = readFileSync(path, 'utf8');
      return id;
    }
    const code = compiled(path);
    const uses = {};
    for (const [, name] of code.matchAll(/\brequire\(["']([^"']+)["']\)/g)) {
      const used = find(name, path);
      if (used) uses[name] = add(used);
    }
    modules[id] =
      `[function(module,exports,require){${code}\n},${JSON.stringify(uses)}]`;
    return id;
  };
  const names = [
    '@i18n/translations',
    '@utils/dateFormat',
    '@utils/translateEnum',
    '@utils/constants/languages',
    '@plugins/types',
    'dayjs',
  ];
  const entry = Object.fromEntries(
    names.map(name => [name, add(find(name, join(root, 'package.json')))]),
  );
  entry.questions = add(join(part, 'tools/compare/questions.js'));
  return `var modules=[${modules.join(',\n')}];
function world(given){
  var made={};
  function load(uses,name){
    if(name in given)return given[name];
    if(!(name in uses))throw new Error('no module '+name);
    var id=uses[name],it=modules[id];
    if(!Array.isArray(it))return it;
    if(!made[id]){made[id]={exports:{}};it[0](made[id],made[id].exports,load.bind(null,it[1]));}
    return made[id].exports;
  }
  return load.bind(null,${JSON.stringify(entry)});
}
world({})('questions');`;
}

/** A program's output, in lines. */
const run = (program, args, TZ, input) =>
  new Promise((done, fail) => {
    const child = spawn(program, args, {
      stdio: ['pipe', 'pipe', 'inherit'],
      env: { ...process.env, TZ },
    });
    const said = [];
    child.stdout.on('data', bytes => said.push(bytes));
    child.on('error', fail);
    child.on('close', status =>
      status === 0
        ? done(Buffer.concat(said).toString().split('\n').slice(0, -1))
        : fail(new Error(`${program} ended with ${status} in ${TZ}`)),
    );
    child.stdin.end(input);
  });

async function compare(zone, work, program, code) {
  const script = join(work, `${zone.replace('/', '-')}.js`);
  writeFileSync(script, `var ZONE=${JSON.stringify(zone)};\n${code}`);
  const lines = await run(process.env.HERMES, ['-O', '-w', script], zone);
  const questions = lines.filter((_, i) => i % 2 === 0);
  const answers = lines.filter((_, i) => i % 2 === 1).map(l => JSON.parse(l));
  const told = (await run(program, [], zone, questions.join('\n'))).map(line =>
    JSON.parse(line),
  );
  if (!told.length || told.length !== answers.length) {
    throw new Error(`${questions.length} questions, ${told.length} answers`);
  }
  const kinds = {};
  const report = [];
  let wrong = 0;
  answers.forEach((answer, i) => {
    const op = JSON.parse(questions[i])[0];
    const kind = (kinds[op] ??= { asked: 0, differ: 0 });
    kind.asked += 1;
    if (told[i] === answer) return;
    kind.differ += 1;
    wrong += 1;
    if (wrong <= 200) {
      report.push(
        `${zone} ${questions[i]}\n  LNReader ${JSON.stringify(answer)}\n  port     ${JSON.stringify(told[i])}`,
      );
    }
  });
  report.push(`${zone}: ${answers.length} answers, ${wrong} differ`);
  for (const [op, { asked, differ }] of Object.entries(kinds)) {
    report.push(`  ${op}: ${asked}, ${differ} differ`);
  }
  process.stdout.write(`${report.join('\n')}\n`);
  return wrong;
}

const work = mkdtempSync(join(tmpdir(), 'words-'));
try {
  const code = bundle();
  const program = port(work);
  const wrong = await Promise.all(
    zones.map(zone => compare(zone, work, program, code)),
  );
  process.exitCode = wrong.some(Boolean) ? 1 : 0;
} finally {
  rmSync(work, { recursive: true });
}

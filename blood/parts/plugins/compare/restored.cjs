// What LNReader's own reloadInstalledPlugins makes of a restored list of plugins, for drive.py.
// stdin: { installed: the list, code: { id: the text of its index.js } }; stdout: { dropped, installed }.
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');

const ROOT = path.join(__dirname, '../../../..');
const given = JSON.parse(fs.readFileSync(0, 'utf8'));
const kept = { INSTALL_PLUGINS: given.installed };

const load = file => {
  const { code } = babel.transformSync(fs.readFileSync(file, 'utf8'), {
    filename: file,
    babelrc: false,
    configFile: false,
    presets: [
      [
        '@babel/preset-env',
        { targets: { node: 'current' }, modules: 'commonjs' },
      ],
      '@babel/preset-typescript',
    ],
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', code)(
    module,
    module.exports,
    need,
  );
  return module.exports;
};

const need = id => {
  if (id === '@utils/mmkv/mmkv') {
    return {
      getMMKVObject: key => kept[key],
      setMMKVObject: (key, value) => (kept[key] = value),
    };
  }
  if (id === './constants') {
    return load(path.join(ROOT, 'src/plugins/constants.ts'));
  }
  if (id === '@utils/Storages') return { PLUGIN_STORAGE: '/plugins' };
  if (id === '@modules/native-file') {
    return {
      __esModule: true,
      default: {
        readFile: async file => {
          const code = given.code[file.split('/')[2]];
          if (code === undefined) throw new Error('no such file');
          return code;
        },
      },
    };
  }
  // Modules that loading a plugin only hands on; the made-up plugins ask for none of them.
  return new Proxy(
    {},
    { get: (_, name) => (name === '__esModule' ? true : () => '') },
  );
};

load(path.join(ROOT, 'src/plugins/pluginManager.ts'))
  .reloadInstalledPlugins()
  .then(dropped =>
    process.stdout.write(
      JSON.stringify({ dropped, installed: kept.INSTALL_PLUGINS }),
    ),
  );

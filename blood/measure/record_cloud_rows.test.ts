/**
 * Records what LNReader's own code asks of WebDAV, S3, Google Drive and self-hosted servers and what it makes of their
 * answers, into the file LNB_CLOUD_ROWS names. Every server, key and answer is made up. `parts/cloud_backup` plays the
 * same calls in Blood. Run it with:
 * LNB_CLOUD_ROWS=blood/measure/parts/cloud_backup.jsonl npx jest -c blood/measure/jest.cloud.config.js
 */
import fs from 'fs';
import { createHash } from 'crypto';

import * as webdav from '@api/webdav';
import * as s3 from '@api/s3';
import * as drive from '@api/drive';
import * as remote from '@api/remote';
import { download as driveDownload } from '@api/drive/request';
import { createDriveBackup } from '@services/backup/drive';

const NOW = new Date('2026-12-07T06:00:00Z');
const FILE = 'a backup in one file';

type Reply = { status?: number; reason?: string; text?: string };
let mockReplies: Reply[] = [];
let mockCalls: any[] = [];
const mockNext = (
  url: string,
  method: string,
  headers: any,
  more: object,
): Required<Reply> => {
  mockCalls.push({ method, url, headers: { ...headers }, ...more });
  const reply = mockReplies.shift();
  if (!reply) {
    throw new Error(`no answer left for ${method} ${url}`);
  }
  if (reply.status === 0) {
    throw new TypeError('Network request failed');
  }
  return { status: 200, reason: '', text: '', ...reply };
};

jest.mock('expo-file-system', () => ({
  UploadType: { BINARY_CONTENT: 0 },
  File: class {
    digest = async () => mockHash();
  },
  // Called with `new`, which gives back the object that they make.
  UploadTask: function (_: unknown, url: string, options: any) {
    return {
      uploadAsync: async () => {
        const said = mockNext(url, options.httpMethod, options.headers, {
          file: true,
        });
        return { status: said.status, body: said.text };
      },
      release: () => undefined,
    };
  },
  DownloadTask: function (url: string, file: unknown, options: any) {
    return {
      downloadAsync: async () => {
        const said = mockNext(url, 'GET', options.headers, { into: true });
        if (said.status < 200 || said.status >= 300) {
          throw new SyntaxError('the phone refuses it in words of its own');
        }
        return file;
      },
      release: () => undefined,
    };
  },
}));
jest.mock('@modules/native-zip-archive', () => ({
  __esModule: true,
  default: {
    remoteZip: async (_: string, url: string, headers: any) => {
      const said = mockNext(url, 'POST', headers, { file: true });
      if (said.status !== 200) {
        throw new SyntaxError('Network request failed');
      }
      return said.text;
    },
    remoteUnzip: async (_: string, url: string, headers: any) => {
      const said = mockNext(url, 'GET', headers, { into: true });
      if (said.status !== 200) {
        throw new SyntaxError('Network request failed');
      }
    },
  },
}));
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: { getTokens: async () => ({ accessToken: 'key' }) },
}));
jest.mock('@utils/sleep', () => ({ sleep: async () => undefined }));
jest.mock('@services/backup/utils', () => ({
  CACHE_DIR_PATH: '/cache',
  prepareBackupData: async () => ({}),
}));
jest.mock('@services/backup/restoreResult', () => ({}));
jest.mock('@services/backup/backupResult', () => ({
  getBackupCompletionText: () => 'done',
}));
jest.mock('@services/backup/fileSections', () => ({
  getSelectedBackupFileSections: () => [],
}));
const mockHash = () => createHash('sha256').update(FILE).digest('hex');

const rows = new Map<string, { inputs: unknown[]; expected: unknown[] }>();
afterAll(() => {
  const file = process.env.LNB_CLOUD_ROWS;
  if (file) {
    fs.writeFileSync(
      file,
      [...rows.entries()]
        .map(([id, row]) => JSON.stringify({ id, ...row }))
        .join('\n') + '\n',
    );
  }
});
beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['setImmediate', 'nextTick'] });
  (global as any).recordedFetch = async (url: string, init: any = {}) => {
    const said = mockNext(url, init.method ?? 'GET', init.headers, {
      body: init.body ?? '',
    });
    return {
      ok: said.status >= 200 && said.status < 300,
      status: said.status,
      statusText: said.reason,
      headers: { get: () => null },
      text: async () => said.text,
      json: async () => JSON.parse(said.text),
    };
  };
});

// LNReader's WebDAV client cannot sign in with a password such as "p@ss✓", which its uploads can send.
const DAV = {
  url: 'https://cloud.example.com/remote.php/dav/files/alice/',
  remotePath: '/LNReader',
  username: 'alice',
  password: 'p@ss:word"1',
};
const S3 = {
  endpoint: 'https://r2.example.com',
  region: 'auto',
  bucket: 'lnreader-bucket',
  prefix: 'LNReader/',
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  forcePathStyle: true,
};

const ops: Record<string, (config: any, ...args: any[]) => Promise<unknown>> = {
  'webdav test': c => webdav.testConnection(c),
  'webdav list': c => webdav.listBackups(c),
  'webdav upload': (c, name) => webdav.uploadBackup(c, name, '/file'),
  'webdav download': (c, path) => webdav.downloadBackup(c, path, '/file'),
  'webdav delete': (c, path) => webdav.deleteBackup(c, path),
  's3 test': c => s3.testConnection(c),
  's3 list': c => s3.listBackups(c),
  's3 upload': (c, name) => s3.uploadBackup(c, name, '/file'),
  's3 download': (c, key) => s3.downloadBackup(c, key, '/file'),
  's3 delete': (c, key) => s3.deleteBackup(c, key),
  'drive list': () => drive.getBackups(),
  // As the dialog makes the folder of a new backup.
  'drive folder': async (_, name) =>
    drive.makeDir(
      `${name}.backup`,
      (await drive.makeDir(drive.DRIVE_ROOT_FOLDER_NAME)).id,
    ),
  'drive upload': (_, folder) =>
    createDriveBackup({ id: folder } as any, () => undefined),
  'drive download': async (_, folder, name) => {
    const file = await drive.exists(name, false, folder);
    if (!file) {
      throw new Error('no such file');
    }
    await driveDownload(file, '/file');
  },
  'host list': (_, host) => remote.list(host),
  'host upload': (_, host, folder, name) =>
    remote.upload(host, folder, name, '/file'),
  'host download': (_, host, folder, name) =>
    remote.download(host, folder, name, '/file'),
};

const play = async (
  op: string,
  config: object,
  args: unknown[],
  ...replies: Reply[]
) => {
  mockReplies = [...replies];
  mockCalls = [];
  const expected: any = { calls: mockCalls };
  try {
    expected.result = (await ops[op](config, ...args)) ?? null;
  } catch (error: any) {
    // The words of these are the phone's or JavaScript's, and not LNReader's.
    expected.error = error instanceof SyntaxError ? 'engine' : error.message;
    expect(expected.error).not.toMatch(/no answer left/);
  }
  expect([op, expected.error, mockReplies]).toEqual([op, expected.error, []]);
  const row = rows.get(op) ?? { inputs: [], expected: [] };
  row.inputs.push({ op, config, args, replies });
  row.expected.push(JSON.parse(JSON.stringify(expected)));
  rows.set(op, row);
};

const entry = (
  href: string,
  folder: boolean,
  time = '',
  size = '',
  more = '',
) =>
  `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:resourcetype>${folder ? '<d:collection/>' : ''}</d:resourcetype>${time && `<d:getlastmodified>${time}</d:getlastmodified>`}${size && `<d:getcontentlength>${size}</d:getcontentlength>`}${more}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
const multi = (...all: string[]): Reply => ({
  status: 207,
  reason: 'Multi-Status',
  text: `<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">\n${all.join('\n')}\n</d:multistatus>`,
});
const AT = '/remote.php/dav/files/alice';
const HERE = entry(`${AT}/LNReader/`, true, 'Mon, 07 Dec 2026 04:00:00 GMT');
const NONE: Reply = { status: 404, reason: 'Not Found', text: 'gone' };
const MADE: Reply = { status: 201, reason: 'Created' };

test('WebDAV', async () => {
  await play('webdav test', DAV, [], multi(HERE));
  await play('webdav test', DAV, [], NONE, multi(entry(`${AT}/`, true)));
  await play('webdav test', { ...DAV, remotePath: ' / ' }, [], multi(HERE));
  await play(
    'webdav test',
    {
      ...DAV,
      url: ' cloud.example.com:8443/dav// ',
      username: '',
      password: '',
      remotePath: 'my books/灯台/',
    },
    [],
    multi(entry('https://cloud.example.com:8443/dav/my%20books/', true)),
  );
  for (const [status, reason] of [
    [401, 'Unauthorized'],
    [403, ''],
    [405, 'Method Not Allowed'],
    [500, 'Internal Server Error'],
  ] as const) {
    await play('webdav test', DAV, [], { status, reason });
  }
  await play('webdav test', DAV, [], NONE, NONE);
  await play('webdav test', DAV, [], { status: 0 });
  await play('webdav test', { ...DAV, url: 'ftp://cloud.example.com' }, []);
  await play('webdav test', { ...DAV, url: '  ' }, []);

  const time = (hour: number) =>
    `Mon, 07 Dec 2026 ${String(hour).padStart(2, '0')}:00:00 GMT`;
  await play(
    'webdav list',
    DAV,
    [],
    multi(
      HERE,
      entry(`${AT}/LNReader/old.zip`, false, time(1), '1048576'),
      entry(`${AT}/LNReader/notes.txt`, false, time(9), '12'),
      entry(`${AT}/LNReader/folder.zip/`, true, time(9)),
      entry(
        `${AT}/LNReader/Salt%20%26%20Sea%20100%25.ZIP`,
        false,
        time(3),
        '0',
      ),
      entry(`${AT}/LNReader/a&amp;b.zip`, false, time(2), '77'),
      entry(`${AT}/LNReader/%E7%81%AF%E5%8F%B0.zip`, false, time(5), '5'),
      entry(`${AT}/LNReader/no-time.zip`, false, '', '9'),
      entry(`${AT}/LNReader/no-time-10.zip`, false),
      entry(`${AT}/LNReader/no-time-9.zip`, false, 'soon', '1'),
      entry(`${AT}/LNReader/No-Time.zip`, false),
      entry(`${AT}/LNReader/no_time.zip`, false),
      entry(`${AT}/LNReader/b.zip`, false, time(2), '78', '<oc:id>3</oc:id>'),
    ),
  );
  await play('webdav list', DAV, [], multi(HERE));
  await play('webdav list', DAV, [], NONE);
  await play('webdav list', DAV, [], { status: 401, reason: 'Unauthorized' });
  await play(
    'webdav list',
    { ...DAV, remotePath: '' },
    [],
    multi(entry(`${AT}/`, true), entry(`${AT}/top.zip`, false, time(1), '3')),
  );
  await play('webdav list', DAV, [], {
    status: 207,
    text: '<?xml version="1.0"?><multistatus xmlns="DAV:"><response><href>https://cloud.example.com/remote.php/dav/files/alice/LNReader/plain.zip</href><propstat><prop><getcontentlength>21</getcontentlength><getlastmodified>Mon, 07 Dec 2026 01:00:00 GMT</getlastmodified><resourcetype/></prop><status>HTTP/1.1 200 OK</status></propstat></response></multistatus>',
  });

  for (const name of [
    'Winter',
    ' a/b\\\\c.Zip ',
    'Köln 灯台 100%',
    "it's (1)*!",
  ]) {
    await play('webdav upload', DAV, [name], MADE);
  }
  await play('webdav upload', { ...DAV, remotePath: '/' }, ['x'], {
    status: 204,
  });
  await play('webdav upload', DAV, ['x'], NONE, NONE, NONE, MADE, MADE);
  await play(
    'webdav upload',
    { ...DAV, remotePath: '/books/LN/deep' },
    ['x'],
    { status: 409, reason: 'Conflict' },
    NONE,
    multi(entry(`${AT}/books/`, true)),
    NONE,
    MADE,
    MADE,
    // The client as it is built for the app looks at a second new folder once more.
    multi(entry(`${AT}/books/LN/deep/`, true)),
    MADE,
  );
  await play(
    'webdav upload',
    { ...DAV, remotePath: '/books/LN' },
    ['x'],
    { status: 409, reason: 'Conflict' },
    NONE,
    multi(entry(`${AT}/books`, false, '', '4')),
  );
  await play('webdav upload', DAV, ['x'], { status: 412 });
  await play('webdav upload', DAV, ['x'], { status: 507, text: '' });
  await play('webdav upload', DAV, ['x'], {
    status: 403,
    text: `  ${'no '.repeat(90)}`,
  });
  await play('webdav upload', DAV, ['x'], NONE, multi(HERE), NONE);

  await play('webdav download', DAV, ['/LNReader/灯台 100%.zip'], {});
  await play('webdav download', DAV, ['/LNReader/x.zip'], NONE);
  await play('webdav delete', DAV, ["/LNReader/it's 100% (1).zip"], {
    status: 204,
  });
  await play('webdav delete', DAV, ['/LNReader/x.zip'], NONE);
});

const page = (body: string): Reply => ({
  text: `<?xml version="1.0" encoding="UTF-8"?>\n<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${body}</ListBucketResult>`,
});
const thing = (key: string, time = '', size = '') =>
  `<Contents><Key>${key}</Key>${time && `<LastModified>${time}</LastModified>`}${size && `<Size>${size}</Size>`}<Owner><ID>1</ID><Key>inner</Key></Owner></Contents>`;
const problem = (status: number, code: string, message: string): Reply => ({
  status,
  text: `<?xml version="1.0"?>\n<Error>${code && `<Code>${code}</Code>`}${message && `<Message>${message}</Message>`}<Details><Code>Inner</Code></Details></Error>`,
});

test('S3', async () => {
  await play('s3 test', S3, [], page(''));
  await play(
    's3 test',
    { ...S3, prefix: '', region: ' ', forcePathStyle: false },
    [],
    page(''),
  );
  await play(
    's3 test',
    {
      ...S3,
      endpoint: ' http://10.0.0.5:9000/base/ ',
      bucket: ' my-backups ',
      prefix: '/a b/ü',
    },
    [],
    page(''),
  );
  await play(
    's3 test',
    { ...S3, endpoint: 's3.example.com:443' },
    [],
    page(''),
  );
  await play(
    's3 test',
    S3,
    [],
    problem(403, 'InvalidAccessKeyId', 'No such key'),
  );
  await play('s3 test', S3, [], problem(403, 'SignatureDoesNotMatch', ''));
  await play('s3 test', S3, [], problem(403, '', 'Just words &amp; more'));
  await play('s3 test', S3, [], { status: 502, text: '<html>Bad</html>' });
  await play('s3 test', S3, [], { status: 404 });
  await play('s3 test', S3, [], {
    text: '<!doctype html><html><body>OK</body></html>',
  });
  await play('s3 test', S3, [], {
    ...problem(200, 'InternalError', 'Upstream fault'),
  });
  await play('s3 test', S3, [], { text: '' });
  await play('s3 test', S3, [], { status: 0 });
  await play('s3 test', { ...S3, endpoint: 'ftp://r2.example.com' }, []);
  await play('s3 test', { ...S3, endpoint: ' ' }, []);
  await play('s3 test', { ...S3, bucket: ' ' }, []);

  const many = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) =>
      thing(
        `LNReader/b${from + i}.zip`,
        new Date(Date.UTC(2026, 10, 1, 0, (from + i) * 7)).toISOString(),
        String((from + i) * 1000),
      ),
    ).join('');
  await play(
    's3 list',
    S3,
    [],
    page(
      `<IsTruncated>true</IsTruncated><NextContinuationToken>a+b/c= &amp;2</NextContinuationToken>${many(0, 1000)}`,
    ),
    page(
      `${many(1000, 1000)}<IsTruncated> True </IsTruncated><NextContinuationToken>third</NextContinuationToken>`,
    ),
    page(`<IsTruncated>false</IsTruncated>${many(2000, 23)}`),
  );
  await play(
    's3 list',
    S3,
    [],
    page(
      `<IsTruncated>true</IsTruncated><NextContinuationToken>same</NextContinuationToken>${thing('LNReader/one.zip')}`,
    ),
    page(
      `<IsTruncated>true</IsTruncated><NextContinuationToken>same</NextContinuationToken>${thing('LNReader/two.zip', '', 'x')}`,
    ),
  );
  await play(
    's3 list',
    S3,
    [],
    page(
      [
        thing('LNReader/', '2026-12-07T10:00:00.000Z', '0'),
        thing(
          'LNReader/novels &amp; chapters.ZIP',
          '2026-12-07T10:00:00.000Z',
          '1048576',
        ),
        thing('LNReader/notes.txt', '2026-12-07T10:00:00.000Z', '4'),
        thing('LNReader/a/b.zip', '2026-12-07T10:00:00.000Z', '-4'),
        thing('other/c.zip', '2026-12-07T10:00:00.000Z', '12'),
        thing(
          'LNReader/&#x706F;&#21488;.zip',
          '2026-12-08T10:00:00.000Z',
          '1e3',
        ),
        thing(' LNReader/spaced.zip', 'never', '1'),
      ].join('') +
        '<CommonPrefixes><Prefix>LNReader/a/</Prefix></CommonPrefixes>',
    ),
  );
  await play('s3 list', { ...S3, prefix: ' ' }, [], page(thing('top.zip')));
  await play(
    's3 list',
    S3,
    [],
    problem(404, 'NoSuchBucket', 'The bucket does not exist'),
  );

  for (const name of [
    'Winter',
    ' a/b\\\\c.Zip ',
    "Köln 灯台 100% it's (1)*!",
  ]) {
    await play('s3 upload', S3, [name], {});
  }
  await play(
    's3 upload',
    { ...S3, prefix: '', forcePathStyle: false },
    ['x'],
    {},
  );
  await play('s3 upload', S3, ['x'], { status: 412 });
  await play(
    's3 upload',
    S3,
    ['x'],
    problem(409, 'ConditionalRequestConflict', 'Two at once'),
  );
  await play(
    's3 upload',
    S3,
    ['x'],
    problem(409, 'OperationAborted', 'Something else'),
  );
  await play('s3 upload', S3, ['x'], { status: 500, text: 'oops' });

  await play('s3 download', S3, ['LNReader/灯台 100%.zip'], {});
  await play(
    's3 download',
    S3,
    ['LNReader/x.zip'],
    problem(404, 'NoSuchKey', 'Gone'),
  );
  await play('s3 delete', S3, ["LNReader/it's 100% (1).zip"], { status: 204 });
  await play(
    's3 delete',
    S3,
    ['LNReader/x.zip'],
    problem(403, 'AccessDenied', 'No'),
  );
});

const json = (body: unknown, status = 200): Reply => ({
  status,
  text: JSON.stringify(body),
});
const folder = (id: string, name: string, createdTime?: string) => ({
  id,
  name,
  createdTime,
  parents: ['r1'],
});
const wrong = (message: string, status: number) =>
  json({ error: { message, code: status } }, status);

test('Google Drive', async () => {
  const roots = json({
    files: [
      folder('r1', 'LNReader'),
      folder('r2', 'lnreader'),
      folder("r'3", 'LNReader'),
    ],
  });
  await play(
    'drive list',
    {},
    [],
    roots,
    json({
      files: [
        folder('b1', 'Old.backup', '2024-01-01T00:00:00.000Z'),
        folder('b2', 'Notes', '2026-01-01T00:00:00.000Z'),
      ],
    }),
    json({
      nextPageToken: 'more==',
      files: [folder('b3', 'New 灯台.backup', '2026-06-01T00:00:00.000Z')],
    }),
    json({ files: [folder('b4', 'Mid.backup', '2025-06-01T00:00:00.000Z')] }),
  );
  await play('drive list', {}, [], json({ files: [] }));
  await play('drive list', {}, [], json({}));
  await play('drive list', {}, [], wrong('Rate limit exceeded', 403));
  await play('drive list', {}, [], {
    status: 500,
    reason: 'Server Error',
    text: 'oops',
  });
  await play('drive list', {}, [], { status: 0 });

  await play(
    'drive folder',
    {},
    ["Köln's / \\ 1"],
    json({ files: [] }),
    json(folder('r1', 'LNReader')),
    json({ files: [folder('b9', 'Another.backup')] }),
    json(folder('b1', 'x')),
  );
  await play(
    'drive folder',
    {},
    ['Winter'],
    json({ files: [folder('r1', 'LNReader')] }),
    json({ files: [folder('b1', 'Winter.backup')] }),
  );
  await play(
    'drive folder',
    {},
    ['Winter'],
    json({ files: [folder('r1', 'LNReader')] }),
    json({ files: [] }),
    wrong('The storage quota is exceeded', 403),
  );

  const up = json({ id: 'f2', parents: ['root'] });
  const same = json({
    files: [
      folder('f2', 'data.zip'),
      folder('f1', 'data.zip'),
      folder('f0', 'data.zip'),
    ],
  });
  await play(
    'drive upload',
    {},
    ['b1'],
    up,
    json({ id: 'f2' }),
    json({ files: [] }),
  );
  await play(
    'drive upload',
    {},
    ['b1'],
    json({ id: 'f2' }),
    json({ id: 'f2' }),
    wrong('no', 500),
  );
  await play(
    'drive upload',
    {},
    ['b1'],
    up,
    json({ id: 'f2' }),
    same,
    { status: 204 },
    wrong('no', 403),
  );
  await play('drive upload', {}, ['b1'], up, wrong('Not allowed', 403), {
    status: 204,
  });
  await play('drive upload', {}, ['b1'], { text: 'not JSON' });

  await play('drive download', {}, ['b1', 'data.zip'], same, {});
});

test('a self-hosted server', async () => {
  const at = 'http://10.0.0.5:8000';
  await play(
    'host list',
    {},
    [at],
    json(['Winter.backup', 'Köln 灯台.backup', 'notes']),
  );
  await play('host list', {}, [at], { status: 0 });
  await play('host list', {}, [at], { text: 'not JSON' });
  await play('host upload', {}, [at, "Köln's #1 100%.backup", 'data.zip'], {});
  await play('host upload', {}, [at, 'why?.backup', 'data.zip']);
  await play('host upload', {}, [at, 'x.backup', 'data.zip'], { status: 201 });
  await play('host download', {}, [at, 'a b/c.backup', 'novel-files.zip'], {});
  await play('host download', {}, [at, 'x.backup', 'data.zip'], NONE);
});

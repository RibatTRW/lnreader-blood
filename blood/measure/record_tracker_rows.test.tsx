/**
 * Records what LNReader's own tracker services, hooks, scraper and Discover pages send and answer, for the rows of
 * `blood/parity/trackers.json`, into the file LNB_TRACKER_ROWS names. Every answer of a service is made up, in the shape
 * the service sends. `parts/trackers` plays the same steps in Blood. Run it with:
 * LNB_TRACKER_ROWS=blood/measure/parts/trackers.jsonl npx jest -c blood/measure/jest.trackers.config.js
 */
import fs from 'fs';
import { act, render, renderHook } from '@testing-library/react-native';
import { useMMKV } from 'react-native-mmkv';

import { aniListTracker } from '@services/Trackers/aniList';
import { kitsuTracker } from '@services/Trackers/kitsu';
import * as kitsu from '@services/Trackers/kitsu';
import { mangaUpdatesTracker } from '@services/Trackers/mangaUpdates';
import * as mangaUpdates from '@services/Trackers/mangaUpdates';
import { myAnimeListTracker } from '@services/Trackers/myAnimeList';
import {
  scrapeSearchResults,
  scrapeTopNovels,
} from '@screens/browse/discover/MyAnimeListScraper';
import { useTracker } from '@hooks/persisted/useTracker';
import {
  getAniListScoreFormatting,
  getKitsuScoreFormatting,
  getMyAnimeListScoreLabel,
  getStatusLabel,
} from '@screens/novel/components/Tracker/constants';
import AniListTopNovels from '@screens/browse/discover/AniListTopNovels';
import MalTopNovels from '@screens/browse/discover/MalTopNovels';

const NOW = Date.UTC(2027, 0, 15, 8, 30, 0);

let mockReturnUrl: string | undefined;
let mockAsked: unknown[] = [];
let mockBar: any;
let mockList: any;
let mockTracker: any;
const mockToasts: string[] = [];
jest.mock('expo-web-browser', () => ({
  openAuthSessionAsync: async (url: string, back: string) => {
    mockAsked.push([url, back]);
    return mockReturnUrl === undefined
      ? { type: 'cancel' }
      : { type: 'success', url: mockReturnUrl };
  },
  openBrowserAsync: async (url: string) => mockAsked.push([url]),
}));
jest.mock('expo-linking', () => ({
  createURL: (path: string) => `lnreader://${path}`,
}));
jest.mock('@utils/showToast', () => ({
  showToast: (words: string) => mockToasts.push(words),
}));
jest.mock('@hooks/persisted', () => ({
  useTheme: () => ({}),
  useTracker: () => ({ tracker: mockTracker }),
}));
jest.mock('@components', () => ({
  SafeAreaView: ({ children }: any) => children,
  SearchbarV2: (props: any) => {
    mockBar = props;
    return null;
  },
}));
jest.mock('@components/ErrorView/ErrorView', () => ({ ErrorView: () => null }));
jest.mock('@screens/browse/discover/DiscoverNovelCard', () => () => null);
jest.mock('@screens/browse/loadingAnimation/TrackerLoading', () => () => {
  mockList = undefined;
  return null;
});
jest.mock('@screens/browse/loadingAnimation/MalLoading', () => () => {
  mockList = undefined;
  return null;
});
jest.mock('react-native/Libraries/Lists/FlatList', () => ({
  __esModule: true,
  default: (props: any) => {
    mockList = props;
    return null;
  },
}));

type Reply = { status?: number; body?: unknown; text?: string; fails?: string };
type Call = { method: string; url: string; headers: unknown; body?: string };
let replies: Reply[] = [];
let calls: Call[] = [];

const answer = (reply: Reply) => {
  const text = reply.text ?? JSON.stringify(reply.body);
  return {
    status: reply.status ?? 200,
    json: async () => JSON.parse(text),
    text: async () => text,
  };
};
const fakeFetch = async (url: string, init: any = {}) => {
  calls.push({
    method: init.method ?? 'GET',
    url,
    headers: Object.entries(init.headers ?? {}),
    body: init.body,
  });
  const reply = replies.shift();
  if (!reply) {
    throw new Error(`no answer left for ${url}`);
  }
  if (reply.fails) {
    throw new TypeError(reply.fails);
  }
  return answer(reply);
};

const rows = new Map<string, { inputs: unknown[]; expected: unknown[] }>();
const keep = (id: string, input: unknown, expected: unknown) => {
  const row = rows.get(id) ?? { inputs: [], expected: [] };
  row.inputs.push(input);
  row.expected.push(JSON.parse(JSON.stringify(expected)));
  rows.set(id, row);
};
afterAll(() => {
  const file = process.env.LNB_TRACKER_ROWS;
  if (file) {
    fs.writeFileSync(
      file,
      [...rows.entries()]
        .sort((a, b) => (a[0] < b[0] ? -1 : 1))
        .map(([id, row]) => JSON.stringify({ id, ...row }))
        .join('\n') + '\n',
    );
  }
});
beforeEach(() => {
  global.fetch = fakeFetch as any;
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  replies = [];
  calls = [];
  mockAsked = [];
  mockToasts.length = 0;
});

const trackers: Record<string, any> = {
  AniList: aniListTracker,
  MyAnimeList: myAnimeListTracker,
  MangaUpdates: {
    ...mangaUpdatesTracker,
    login: mangaUpdates.authenticateWithCredentials,
  },
  Kitsu: { ...kitsuTracker, login: kitsu.authenticateWithCredentials },
};
const auths: Record<string, any> = {
  AniList: {
    accessToken: 'al-token',
    meta: { userId: 77, scoreFormat: 'POINT_100' },
  },
  MyAnimeList: { accessToken: 'mal-token', refreshToken: 'mal-refresh+/=' },
  MangaUpdates: { accessToken: 'mu-token' },
  Kitsu: {
    accessToken: 'ki-token',
    refreshToken: 'ki-refresh',
    meta: { userId: '991', refreshToken: 'ki-refresh', createdAt: 1700000000 },
  },
};

/** One call of a service, with what the service answers to each request. `args` come before the sign-in. */
const play = async (
  id: string,
  tracker: string,
  op: string,
  args: unknown[],
  said: Reply[],
  back?: string,
) => {
  replies = [...said];
  calls = [];
  mockAsked = [];
  mockReturnUrl = back;
  const expected: any = { calls };
  const given = op === 'login' ? args : [...args, auths[tracker]];
  try {
    expected.result =
      (await trackers[tracker][op](...(op === 'authenticate' ? [] : given))) ??
      null;
  } catch (error: any) {
    expected.error =
      error instanceof TypeError || error instanceof SyntaxError
        ? 'engine'
        : (error.message ?? error);
  }
  if (op === 'authenticate') {
    expected.asked = mockAsked;
  }
  expect(replies).toEqual([]);
  keep(id, { tracker, op, args, replies: said, back }, expected);
};

const LISTED = [
  ['CURRENT', 12, 75],
  ['PLANNING', 0, 0],
  ['COMPLETED', 311, 100],
  ['DROPPED', 3.4, 15],
  ['PAUSED', 40.5, 50.5],
  ['REPEATING', 7, 1],
] as const;
const entry = (status: string, progress: number, score: number) => ({
  status,
  progress,
  score,
});
const TITLES = ['Salt Road', 'The Lantern & the Sea: 100% “Köln” 灯台'];

test('AniList', async () => {
  const viewer = {
    data: {
      Viewer: { id: 77, mediaListOptions: { scoreFormat: 'POINT_10_DECIMAL' } },
    },
  };
  await play(
    'TRK-01',
    'AniList',
    'authenticate',
    [],
    [{ body: viewer }],
    'lnreader://tracker/AL#access_token=al.to-ken_1&token_type=Bearer&expires_in=31536000',
  );
  await play(
    'TRK-01',
    'AniList',
    'authenticate',
    [],
    [{ body: viewer }],
    'lnreader://tracker/AL#expires_at=1830000000&access_token=x',
  );
  await play('TRK-01', 'AniList', 'authenticate', [], []);

  const media = [
    {
      id: 11,
      chapters: 120,
      title: { userPreferred: 'Salt Road' },
      coverImage: { extraLarge: 'https://img.example/11.jpg' },
    },
    {
      id: 12,
      chapters: null,
      title: { userPreferred: '灯台守の時計' },
      coverImage: { extraLarge: 'https://img.example/12.png' },
    },
  ];
  for (const title of TITLES) {
    await play(
      'TRK-11',
      'AniList',
      'handleSearch',
      [title],
      [{ body: { data: { Page: { media } } } }],
    );
  }
  await play(
    'TRK-11',
    'AniList',
    'handleSearch',
    ['nothing'],
    [{ body: { data: { Page: { media: [] } } } }],
  );
  await play(
    'TRK-11',
    'AniList',
    'handleSearch',
    ['gone'],
    [{ fails: 'no network' }],
  );

  for (const [status, progress, score] of LISTED) {
    await play(
      'TRK-12',
      'AniList',
      'getUserListEntry',
      [11],
      [
        {
          body: {
            data: {
              MediaList: {
                id: 5,
                status,
                progress,
                score,
                media: { chapters: 120 },
              },
            },
          },
        },
      ],
    );
    await play(
      'TRK-13',
      'AniList',
      'updateUserListEntry',
      [11, entry(status, progress, score)],
      [
        {
          body: {
            data: {
              SaveMediaListEntry: {
                id: 5,
                status,
                progress: Math.round(progress || 1),
                score,
              },
            },
          },
        },
      ],
    );
  }
  await play(
    'TRK-12',
    'AniList',
    'getUserListEntry',
    [12],
    [
      {
        status: 404,
        body: {
          errors: [{ message: 'Not Found.', status: 404 }],
          data: { MediaList: null },
        },
      },
    ],
  );
  for (const part of [{ status: 'PAUSED' }, { progress: 8 }, { score: 60 }]) {
    await play(
      'TRK-13',
      'AniList',
      'updateUserListEntry',
      [11, part],
      [
        {
          body: {
            data: {
              SaveMediaListEntry: {
                id: 5,
                status: 'PAUSED',
                progress: 8,
                score: 60,
              },
            },
          },
        },
      ],
    );
  }
  await play(
    'TRK-13',
    'AniList',
    'updateUserListEntry',
    [11, { progress: 9 }],
    [
      {
        status: 401,
        body: {
          errors: [{ message: 'Invalid token', status: 401 }],
          data: { SaveMediaListEntry: null },
        },
      },
    ],
  );
});

const MAL = [
  'reading',
  'plan_to_read',
  'completed',
  'dropped',
  'on_hold',
  'reading',
];
test('MyAnimeList', async () => {
  const token = {
    token_type: 'Bearer',
    expires_in: 2678400,
    access_token: 'mal-a',
    refresh_token: 'mal-r',
  };
  await play(
    'TRK-02',
    'MyAnimeList',
    'authenticate',
    [],
    [{ body: token }],
    'lnreader://tracker/MAL?code=def502-a.b_c~d&state=x',
  );
  await play(
    'TRK-02',
    'MyAnimeList',
    'authenticate',
    [],
    [],
    'lnreader://tracker/MAL',
  );
  await play('TRK-02', 'MyAnimeList', 'authenticate', [], []);
  await play('TRK-07', 'MyAnimeList', 'revalidate', [], [{ body: token }]);

  const node = (id: number, title: string, media_type: string) => ({
    node: {
      id,
      title,
      media_type,
      main_picture: {
        medium: `https://img.example/${id}.jpg`,
        large: `https://img.example/${id}l.jpg`,
      },
    },
  });
  for (const title of TITLES) {
    await play(
      'TRK-14',
      'MyAnimeList',
      'handleSearch',
      [title],
      [
        {
          body: {
            data: [
              node(21, 'Salt Road', 'light_novel'),
              node(22, 'Salt Road', 'manga'),
              node(23, 'حكاية الفانوس', 'light_novel'),
            ],
          },
        },
      ],
    );
  }
  await play(
    'TRK-14',
    'MyAnimeList',
    'handleSearch',
    ['ab'],
    [{ status: 400, body: { error: 'bad_request', message: 'invalid q' } }],
  );
  for (let i = 0; i < LISTED.length; i++) {
    const [status, progress, score] = LISTED[i];
    const kept = {
      status: MAL[i],
      score: Math.floor(score / 10),
      num_chapters_read: Math.round(progress),
      is_rereading: status === 'REPEATING',
      updated_at: '2026-12-01T00:00:00+00:00',
    };
    await play(
      'TRK-15',
      'MyAnimeList',
      'getUserListEntry',
      [21],
      [
        {
          body: {
            id: 21,
            title: 'Salt Road',
            num_chapters: 0,
            my_list_status: kept,
          },
        },
      ],
    );
    await play(
      'TRK-16',
      'MyAnimeList',
      'updateUserListEntry',
      [21, entry(status, progress, Math.floor(score / 10))],
      [{ body: kept }],
    );
  }
  const fresh = {
    status: 'reading',
    score: 0,
    num_chapters_read: 0,
    is_rereading: false,
  };
  await play(
    'TRK-15',
    'MyAnimeList',
    'getUserListEntry',
    [21],
    [
      { body: { id: 21, title: 'Salt Road', num_chapters: 88 } },
      { body: fresh },
    ],
  );
  for (const part of [{ status: 'PAUSED' }, { progress: 8 }, { score: 6 }]) {
    await play(
      'TRK-16',
      'MyAnimeList',
      'updateUserListEntry',
      [21, part],
      [
        {
          body: { ...fresh, status: 'on_hold', score: 6, num_chapters_read: 8 },
        },
      ],
    );
  }
  await play(
    'TRK-16',
    'MyAnimeList',
    'updateUserListEntry',
    [21, { progress: 9 }],
    [{ status: 401, body: { error: 'invalid_token' } }],
  );
});

test('MangaUpdates', async () => {
  const words = ['reader one', 'pa ss"wörd&='];
  await play('TRK-03', 'MangaUpdates', 'login', words, [
    { body: { status: 'success', context: { session_token: 'mu-s', uid: 4 } } },
  ]);
  await play('TRK-03', 'MangaUpdates', 'login', words, [
    {
      status: 401,
      body: {
        status: 'exception',
        reason: 'Invalid',
        message: 'Username or password is wrong',
      },
    },
  ]);
  await play('TRK-03', 'MangaUpdates', 'login', words, [
    { status: 502, text: '<html>' },
  ]);
  await play('TRK-03', 'MangaUpdates', 'login', words, [
    { body: { status: 'success' } },
  ]);
  const record = (series_id: number, title: string, original?: string) => ({
    record: {
      series_id,
      title,
      image: original ? { url: { original } } : undefined,
    },
  });
  for (const title of TITLES) {
    await play(
      'TRK-17',
      'MangaUpdates',
      'handleSearch',
      [title],
      [
        {
          body: {
            total_hits: 2,
            results: [
              record(
                55099564912,
                'Salt Road (Novel)',
                'https://img.example/mu.jpg',
              ),
              record(7, '灯台'),
            ],
          },
        },
      ],
    );
  }
  await play('TRK-17', 'MangaUpdates', 'handleSearch', ['x'], [{ body: {} }]);
  await play(
    'TRK-17',
    'MangaUpdates',
    'handleSearch',
    ['x'],
    [{ status: 500, text: '' }],
  );
  const ids = [0, 1, 2, 3, 4, 0];
  for (let i = 0; i < LISTED.length; i++) {
    const [status, progress, score] = LISTED[i];
    const list = {
      series: { id: 7, title: '灯台' },
      list_id: ids[i],
      status: { volume: 0, chapter: Math.round(progress) },
    };
    await play(
      'TRK-18',
      'MangaUpdates',
      'getUserListEntry',
      [7],
      [
        { body: list },
        score
          ? { body: { rating: score / 10 } }
          : { status: 404, body: { status: 'exception' } },
      ],
    );
    await play(
      'TRK-19',
      'MangaUpdates',
      'updateUserListEntry',
      [7, entry(status, progress, score / 10)],
      [{ body: { status: 'success' } }, { body: { status: 'success' } }],
    );
  }
  await play(
    'TRK-18',
    'MangaUpdates',
    'getUserListEntry',
    [7],
    [
      { status: 404, body: { status: 'exception' } },
      { status: 404, body: { status: 'exception' } },
    ],
  );
  await play(
    'TRK-19',
    'MangaUpdates',
    'updateUserListEntry',
    [7, entry('PLANNING', 2, 7.5)],
    [
      { status: 400, body: { status: 'exception' } },
      { body: { status: 'success' } },
      { body: { status: 'success' } },
      { body: { status: 'success' } },
    ],
  );
  for (const part of [{ status: 'PAUSED' }, { progress: 8 }, { score: 6.5 }]) {
    await play(
      'TRK-19',
      'MangaUpdates',
      'updateUserListEntry',
      [7, part],
      'score' in part ? [{ body: {} }, { body: {} }] : [{ body: {} }],
    );
  }
  await play(
    'TRK-19',
    'MangaUpdates',
    'updateUserListEntry',
    [7, entry('CURRENT', 9, 1)],
    [{ fails: 'no network' }],
  );
});

test('Kitsu', async () => {
  const words = ['reader@example.org', 'pa ss"wörd&=*~'];
  const oauth = {
    access_token: 'ki-a',
    token_type: 'Bearer',
    created_at: 1799000000,
    expires_in: 2591999,
    refresh_token: 'ki-r',
  };
  await play('TRK-04', 'Kitsu', 'login', words, [
    { body: oauth },
    { body: { data: [{ id: '991', type: 'users' }] } },
  ]);
  await play('TRK-04', 'Kitsu', 'login', words, [
    {
      status: 400,
      body: {
        error: 'invalid_grant',
        error_description: 'The provided authorization grant is invalid.',
      },
    },
  ]);
  await play('TRK-04', 'Kitsu', 'login', words, [
    { status: 502, text: '<html>' },
  ]);
  await play('TRK-04', 'Kitsu', 'login', words, [
    { body: oauth },
    { status: 401, body: {} },
  ]);
  await play('TRK-07', 'Kitsu', 'revalidate', [], [{ body: oauth }]);
  await play(
    'TRK-07',
    'Kitsu',
    'revalidate',
    [],
    [{ status: 401, body: { error: 'invalid_grant' } }],
  );
  const hit = (
    id: number,
    canonicalTitle: string,
    subtype: string | null,
    chapterCount: number | null,
    original?: string,
  ) => ({
    id,
    canonicalTitle,
    subtype,
    chapterCount,
    posterImage: original ? { original } : null,
  });
  const key = { media: { key: 'algolia-key', index: 'production_media' } };
  for (const title of [...TITLES, "it's (a) *test*!~"]) {
    await play(
      'TRK-20',
      'Kitsu',
      'handleSearch',
      [title],
      [
        { body: key },
        {
          body: {
            hits: [
              hit(31, 'Salt Road', 'novel', 120, 'https://img.example/k.jpg'),
              hit(32, 'Salt Road', 'manga', 9),
              hit(33, '灯台', 'novel', null),
            ],
          },
        },
      ],
    );
  }
  await play(
    'TRK-20',
    'Kitsu',
    'handleSearch',
    ['x'],
    [{ status: 401, body: {} }],
  );
  const names = [
    'current',
    'planned',
    'completed',
    'dropped',
    'on_hold',
    'current',
  ];
  const kept = (
    status: string,
    progress: number,
    ratingTwenty: number | null,
  ) => ({
    body: {
      data: [
        {
          id: '8001',
          type: 'libraryEntries',
          attributes: { status, progress, ratingTwenty },
        },
      ],
    },
  });
  for (let i = 0; i < LISTED.length; i++) {
    const [status, progress, score] = LISTED[i];
    await play(
      'TRK-21',
      'Kitsu',
      'getUserListEntry',
      [31],
      [
        kept(
          names[i],
          Math.round(progress),
          score ? Math.max(2, Math.round(score / 5)) : null,
        ),
      ],
    );
    await play(
      'TRK-22',
      'Kitsu',
      'updateUserListEntry',
      [31, entry(status, progress, score / 10)],
      [kept('current', 1, null), { body: {} }],
    );
  }
  await play(
    'TRK-21',
    'Kitsu',
    'getUserListEntry',
    [31],
    [{ body: { data: [] } }],
  );
  await play(
    'TRK-22',
    'Kitsu',
    'updateUserListEntry',
    [31, entry('CURRENT', 4, 0)],
    [{ body: { data: [] } }, { status: 201, body: { data: { id: '8002' } } }],
  );
  await play(
    'TRK-22',
    'Kitsu',
    'updateUserListEntry',
    [31, entry('PLANNING', 0, 7.5)],
    [
      { body: { data: [] } },
      { status: 201, body: { data: { id: '8002' } } },
      { body: {} },
    ],
  );
  for (const part of [{ status: 'PAUSED' }, { progress: 8 }, { score: 6.5 }]) {
    await play(
      'TRK-22',
      'Kitsu',
      'updateUserListEntry',
      [31, part],
      [kept('current', 1, null), { body: {} }],
    );
  }
  await play(
    'TRK-22',
    'Kitsu',
    'updateUserListEntry',
    [31, entry('CURRENT', 9, 1)],
    [kept('current', 1, null), { status: 422, body: {} }],
  );
});

test('labels of the pickers', () => {
  const list = (format: { count: number; label: (n: number) => string }) =>
    Array.from({ length: format.count }, (_, n) => format.label(n));
  keep(
    'TRK-23',
    null,
    Object.fromEntries(LISTED.map(one => [one[0], getStatusLabel(one[0])])),
  );
  for (const format of [
    'POINT_100',
    'POINT_10_DECIMAL',
    'POINT_10',
    'POINT_5',
    'POINT_3',
  ] as const) {
    keep('TRK-25', format, list(getAniListScoreFormatting(format)));
  }
  keep('TRK-26', null, list({ count: 11, label: getMyAnimeListScoreLabel }));
  keep('TRK-27', null, list(getKitsuScoreFormatting()));
});

test('sign-ins kept', () => {
  const store = renderHook(() => useMMKV()).result.current;
  const seen = () =>
    Object.fromEntries(
      [
        'TRACKER',
        'TRACKERS',
        'ACTIVE_TRACKER',
        'TRACKER_MIGRATION_V1_COMPLETED',
      ].map(key => [key, store.getString(key) ?? null]),
    );
  const at = (name: string) => ({
    name,
    auth: { ...auths[name], expiresAt: '2026-01-02T03:04:05.000Z' },
  });
  const all = (...names: string[]) =>
    Object.fromEntries(names.map(name => [name, at(name)]));
  for (const before of [
    { TRACKER: at('AniList') },
    {
      TRACKER: at('MyAnimeList'),
      TRACKERS: all('AniList'),
      ACTIVE_TRACKER: 'AniList',
    },
    { TRACKER: at('AniList'), TRACKER_MIGRATION_V1_COMPLETED: 'true' },
    {},
  ] as Record<string, unknown>[]) {
    store.clearAll();
    for (const [key, value] of Object.entries(before)) {
      store.set(key, typeof value === 'string' ? value : JSON.stringify(value));
    }
    const { unmount } = renderHook(() => useTracker());
    keep('TRK-08', before, seen());
    unmount();
  }
  store.clearAll();
  const { result } = renderHook(() => useTracker());
  const steps: [string, string][] = [
    ['add', 'AniList'],
    ['add', 'Kitsu'],
    ['add', 'MangaUpdates'],
    ['remove', 'Kitsu'],
    ['remove', 'MangaUpdates'],
    ['add', 'Kitsu'],
    ['add', 'AniList'],
    ['remove', 'Kitsu'],
    ['remove', 'AniList'],
  ];
  keep(
    'TRK-05',
    steps,
    steps.map(([what, name]) => {
      act(() => {
        if (what === 'add') {
          result.current.setTracker(name as any, at(name).auth as any);
        } else {
          result.current.removeTracker(name as any);
        }
      });
      const kept = seen();
      return [
        kept.TRACKERS === null ? null : Object.keys(JSON.parse(kept.TRACKERS)),
        kept.ACTIVE_TRACKER,
      ];
    }),
  );
});

const malTop = (from: number, count: number) => {
  const rows = Array.from({ length: count }, (_, k) => {
    const n = from + k;
    const score = n % 7 === 3 ? 'N/A' : (9.2 - n / 100).toFixed(2);
    return `<tr class="ranking-list">
      <td class="rank ac" valign="top"><span class="lightLink top-anime-rank-text rank1">${n + 1}</span></td>
      <td class="title al va-t clearfix word-break">
        <a class="hoverinfo_trigger fl-l ml12 mr8" href="https://site.example/manga/${n}/Title" id="#area${n}" rel="#info${n}">
          <img width="50" height="70" alt="Manga: Title ${n}" class="lazyload" border="0" data-src="https://cdn.example/r/50x70/images/manga/${n % 5}/${1000 + n}.jpg?s=a1b2" data-srcset="https://cdn.example/r/50x70/images/manga/${n % 5}/${1000 + n}.jpg?s=a1b2 1x" />
        </a>
        <div class="detail"><div id="area${n}"><div id="info${n}" rel="a" class="hoverinfo"></div></div>
          <h3 class="manga_h3"><a class="hoverinfo_trigger fs14 fw-b" href="https://site.example/manga/${n}/Title">Salt &amp; Road ${n}: &quot;灯台&quot; &#039;x&#039; &eacute;</a></h3><br>
          <div class="information di-ib mt4">
            Light Novel (${n % 3 ? n : '?'} vols)<br>
            Jan ${2000 + (n % 20)} - Dec ${2010 + (n % 9)}<br>
            ${n},123 members
          </div></div></td>
      <td class="js-top-ranking-score-col ac fs14"><i class="icon-score-star fa-solid fa-star mr4 on"></i><span class="text on score-label score-9">${score}</span></td>
      <td class="js-top-ranking-your-score-col ac fs14"><span class="text score-label score-na">N/A</span></td>
      <td class="status"><a href="#" class="Lightbox_AddEdit button_add">Add to list</a></td>
    </tr>`;
  });
  return `<!DOCTYPE html><html><head><title>Top</title><script>if (1 < 2 && "<tr class='ranking-list'>") {}</script></head><body>
  <!-- <tr class="ranking-list"></tr> --><table border="0" cellpadding="0" cellspacing="0" width="100%" class="top-ranking-table">
  <tr class="table-header"><td class="rank ac">Rank</td><td class="title ac">Title</td><td class="score ac">Score</td></tr>${rows.join('\n')}</table></body></html>`;
};
const malSearch = (
  names: string[],
) => `<html><body><div class="js-categories-seasonal js-block-list list">
  <table border="0" cellpadding="0" cellspacing="0" width="100%">
  <tr><td class="bgColor1 fw-b" width="50"></td><td class="bgColor1"><strong>Title</strong></td><td>Type</td><td>Vol.</td><td>Score</td></tr>
  ${names
    .map(
      (name, n) => `<tr>
    <td class="borderClass bgColor${n % 2}" valign="top" width="50"><div class="picSurround"><a class="hoverinfo_trigger" href="/manga/${n}"><img width="50" height="70" alt="x" class="lazyload" data-src="https://cdn.example/r/50x70/images/manga/3/${2000 + n}.webp?s=9" /></a></div></td>
    <td class="borderClass bgColor0" valign="top"><div id="sarea${n}"></div><a class="hoverinfo_trigger fw-b" href="/manga/${n}"><strong>${name}</strong></a><div class="pt4">A made-up line.<a href="/manga/${n}">read more.</a></div></td>
    <td class="borderClass ac bgColor0" width="45">Light Novel</td>
    <td class="borderClass ac bgColor0" width="40">-</td>
    <td class="borderClass ac bgColor0" width="50">
      ${n % 2 ? 'N/A' : '8.3' + n}
    </td></tr>`,
    )
    .join('\n')}</table></div></body></html>`;

test('MyAnimeList pages', async () => {
  const pages: [string, (page: any) => Promise<unknown>, unknown, string][] = [
    ['BRW-21', scrapeTopNovels, 0, malTop(0, 8)],
    ['BRW-21', scrapeTopNovels, 50, malTop(50, 3)],
    ['BRW-21', scrapeTopNovels, 100, '<html><body>Nothing</body></html>'],
    [
      'BRW-23',
      scrapeSearchResults,
      'salt',
      malSearch([
        'Salt Road',
        'Salt &lt;b&gt; &amp; K&ouml;ln &Scaron;&#x2014;&notin; AT&T &copy 1',
        '灯台守の時計',
        'A<br>B',
      ]),
    ],
    ['BRW-23', scrapeSearchResults, 'a & b', malSearch([])],
  ];
  for (const [id, run, page, text] of pages) {
    replies = [{ text }];
    calls = [];
    const result = await run(page);
    keep(id, { page, text }, { calls, result });
  }
});

/** Plays steps on a Discover page; each answer comes at once. */
const discover = async (
  Page: any,
  steps: [string, string?][],
  reply: (call: Call) => Reply,
) => {
  const made: unknown[] = [];
  calls = [];
  mockAsked = [];
  global.fetch = (async (url: string, init: any) => {
    await fakeFetchNote(url, init);
    const given = reply(calls[calls.length - 1]);
    if (given.fails) {
      throw new TypeError(given.fails);
    }
    return answer(given);
  }) as any;
  const view = render(
    <Page navigation={{ navigate: () => {}, goBack: () => {} }} />,
  );
  await act(async () => {
    await Promise.resolve();
  });
  const look = (step: unknown) => {
    const empty =
      mockList && mockList.data.length === 0
        ? mockList.ListEmptyComponent().props.errorName
        : null;
    made.push({
      step,
      calls: calls.map(call =>
        call.body ? JSON.parse(call.body).variables : call.url,
      ),
      names: mockList ? mockList.data.map((one: any) => one.novelName) : null,
      empty,
      spins: !!mockList?.ListFooterComponent,
      toasts: [...mockToasts],
    });
    calls = [];
    mockToasts.length = 0;
  };
  look(['open']);
  for (const step of steps) {
    await act(async () => {
      const [what, words] = step;
      if (what === 'end') {
        mockList.onEndReached?.();
        mockList.onScroll?.({
          nativeEvent: {
            layoutMeasurement: { height: 600 },
            contentOffset: { y: 400 },
            contentSize: { height: 1000 },
          },
        });
      } else if (what === 'type') {
        mockBar.onChangeText(words);
      } else if (what === 'send') {
        mockBar.onSubmitEditing();
      } else if (what === 'clear') {
        mockBar.clearSearchbar();
      } else if (what === 'site') {
        mockBar.rightIcons[0].onPress();
      } else if (what === 'retry') {
        mockList.ListEmptyComponent().props.actions[0].onPress();
      }
    });
    look(step);
  }
  view.unmount();
  return made;
};
const fakeFetchNote = async (url: string, init: any = {}) => {
  calls.push({
    method: init.method ?? 'GET',
    url,
    headers: [],
    body: init.body,
  });
};

test('Discover pages', async () => {
  const alNovel = (id: number, name: string, extra: any = {}) => ({
    id,
    volumes: 12,
    title: { userPreferred: name },
    coverImage: { extraLarge: `https://img.example/${id}.jpg` },
    averageScore: 81,
    format: 'NOVEL',
    startDate: { month: 4, year: 2009 },
    endDate: { month: 8, year: 2020 },
    ...extra,
  });
  const alPage = (call: Call): Reply => {
    const { search, page } = JSON.parse(call.body!).variables;
    if (search === 'broken') {
      return { fails: 'no network' };
    }
    const media =
      search === 'none'
        ? []
        : [alNovel(page * 10, `${search ?? 'top'} ${page}`)];
    return {
      body: {
        data: {
          Page: { pageInfo: { hasNextPage: !search && page < 3 }, media },
        },
      },
    };
  };
  const steps: [string, string?][] = [
    ['end'],
    ['end'],
    ['end'],
    ['site'],
    ['type', 's'],
    ['type', 'salt'],
    ['send'],
    ['end'],
    ['clear'],
    ['end'],
    ['type', 'none'],
    ['send'],
    ['retry'],
    ['type', 'broken'],
    ['send'],
    ['retry'],
  ];
  mockTracker = { name: 'AniList', auth: auths.AniList };
  keep('BRW-18', steps, await discover(AniListTopNovels, steps, alPage));
  keep('BRW-20', 'site', mockAsked);
  mockTracker = undefined;
  keep(
    'BRW-17',
    'signed out',
    await discover(AniListTopNovels, [['retry']], alPage),
  );
  mockTracker = { name: 'AniList', auth: auths.AniList };
  const media = [
    alNovel(1, 'Salt Road'),
    alNovel(2, '灯台', {
      volumes: null,
      averageScore: null,
      endDate: { month: null, year: null },
    }),
    alNovel(3, 'One month', { endDate: { month: 4, year: 2009 } }),
    alNovel(4, 'No dates', {
      startDate: { month: null, year: 2011 },
      endDate: { month: null, year: null },
    }),
  ];
  const body = { data: { Page: { pageInfo: { hasNextPage: false }, media } } };
  calls = [];
  global.fetch = fakeFetch as any;
  replies = [{ body }];
  const view = render(<AniListTopNovels {...({ navigation: {} } as any)} />);
  await act(async () => {
    await Promise.resolve();
  });
  keep('BRW-17', { replies: [{ body }] }, { calls, novels: mockList.data });
  view.unmount();

  mockAsked = [];
  let broken = false;
  const malPage = (call: Call): Reply => {
    if (broken || call.url.includes('broken')) {
      return { fails: 'no network' };
    }
    const limit = /limit=(\d+)/.exec(call.url);
    return {
      text: limit
        ? malTop(Number(limit[1]), 2)
        : malSearch(call.url.includes('none') ? [] : ['Found']),
    };
  };
  const malSteps: [string, string?][] = [
    ['end'],
    ['end'],
    ['site'],
    ['type', 's'],
    ['type', 'salt'],
    ['send'],
    ['end'],
    ['clear'],
    ['end'],
    ['type', 'none'],
    ['send'],
    ['retry'],
    ['type', 'broken'],
    ['send'],
    ['retry'],
  ];
  keep('BRW-22', malSteps, await discover(MalTopNovels, malSteps, malPage));
  keep('BRW-24', 'site', mockAsked);
  broken = true;
  keep('BRW-26', 'offline', await discover(MalTopNovels, [['retry']], malPage));
});

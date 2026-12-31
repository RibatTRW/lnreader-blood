/**
 * Records what LNReader's own hooks and filter sheet answer to the steps below, for the Browse rows BRW-27, 28, 36 to 45,
 * SRC-02, 03, 04, 06 and 11, into the file LNB_BROWSE_ROWS names. `parts/browse` plays the same steps in Blood.
 * Run it with: LNB_BROWSE_ROWS=blood/measure/parts/browse.jsonl npx jest -c blood/measure/jest.browse.config.js
 */
import fs from 'fs';
import React from 'react';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react-native';

import {
  useBrowseSource,
  useSearchSource,
} from '@screens/BrowseSourceScreen/useBrowseSource';
import {
  clearFilterSuggestionsCache,
  useFilterSuggestions,
} from '@screens/BrowseSourceScreen/useFilterSuggestions';
import FilterBottomSheet from '@screens/BrowseSourceScreen/components/FilterBottomSheet';
import { useGlobalSearch } from '@screens/GlobalSearchScreen/hooks/useGlobalSearch';
import { resolveSharedUrl } from '@services/share/resolveSharedUrl';

let mockPlugins: any[] = [];
let mockLimit: number | undefined = 3;
let mockFocus: (() => () => void) | undefined;
let mockStored: { path: string } | undefined;
const mockGetPlugin = jest.fn();
const mockSuggest = jest.fn();

jest.mock('@plugins/pluginManager', () => ({
  INSTALLED_PLUGINS_KEY: 'INSTALL_PLUGINS',
  getPlugin: (id: string) => mockGetPlugin(id),
  getFilterSuggestions: (...a: unknown[]) => mockSuggest(...a),
}));
jest.mock('@utils/mmkv/mmkv', () => ({ getMMKVObject: () => mockPlugins }));
jest.mock('@database/queries/NovelQueries', () => ({
  getNovelByPathPrefix: () => mockStored,
}));
jest.mock('@hooks/persisted', () => ({
  useTheme: () => ({ surface: '#ffffff', onSurface: '#000000' }),
  useFilteredInstalledPlugins: () => mockPlugins,
  useBrowseSettings: () => ({ globalSearchConcurrency: mockLimit }),
}));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (run: () => () => void) => {
    mockFocus = run;
  },
}));
jest.mock('@hooks', () => ({
  useBoolean: require('@hooks/common/useBoolean').default,
}));
jest.mock('@hooks/common/useKeyboardHeight', () => ({
  useKeyboardHeight: () => 0,
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@components/BottomSheet/measureInWindow', () => ({
  useMeasureInWindow: () => jest.fn(),
}));
jest.mock('@lodev09/react-native-true-sheet', () => ({
  TrueSheetOverlay: ({ children }: any) => children,
}));
jest.mock('@components/BottomSheet/BottomSheet', () => ({
  __esModule: true,
  default: ({ children }: any) => children,
}));
jest.mock('@components/Checkbox/Checkbox', () => {
  const { createElement } = require('react');
  const { Text } = require('react-native');
  return {
    Checkbox: ({ label, status, onPress }: any) =>
      createElement(Text, { onPress }, `${label}=${status}`),
  };
});
jest.mock('@components/Switch/Switch', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@components/index', () => {
  const { createElement, Fragment } = require('react');
  const { Text } = require('react-native');
  const Menu = ({ visible, anchor, children }: any) =>
    createElement(Fragment, null, anchor, visible ? children : null);
  Menu.Item = ({ title, onPress }: any) =>
    createElement(Text, { onPress }, `item ${title}`);
  return {
    Menu,
    Button: ({ title, onPress }: any) =>
      createElement(Text, { onPress }, `button ${title}`),
  };
});

const rows: { id: string; inputs: unknown; expected: unknown }[] = [];
afterAll(() => {
  const file = process.env.LNB_BROWSE_ROWS;
  if (file) {
    rows.sort((a, b) => (a.id < b.id ? -1 : 1));
    fs.writeFileSync(
      file,
      rows.map(row => JSON.stringify(row)).join('\n') + '\n',
    );
  }
});
beforeEach(() => {
  mockGetPlugin.mockReset();
  mockSuggest.mockReset();
  mockStored = undefined;
});

type Step = [string, ...any[]];
const plugin = (id: string, name: string, site: string) => ({
  id,
  name,
  site,
  lang: 'English',
  version: '1.0.0',
  url: '',
  iconUrl: '',
});
const novels = (names: string[]) =>
  names.map(name => ({ name, path: `/${name}`, cover: undefined }));
type Call = { said: any; done: (v: any) => void; fail: (e: Error) => void };
const call = (calls: Call[], said: any) =>
  new Promise<any>((done, fail) => calls.push({ said, done, fail }));

const pages = async (kind: 'browse' | 'search', steps: Step[]) => {
  const calls: Call[] = [];
  const filters = { own: { type: 'Switch', label: 'Own', value: true } };
  const chosen = { own: { type: 'Switch', value: false } };
  const name = (f: any) =>
    f === filters ? 'own' : f === chosen ? 'chosen' : f;
  mockGetPlugin.mockReturnValue({
    filters,
    popularNovels: (page: number, o: any) =>
      call(calls, [name(o.filters), page]),
    searchNovels: (words: string, page: number) => call(calls, [words, page]),
  });
  const { result } = renderHook(() =>
    kind === 'browse' ? useBrowseSource('p', false) : useSearchSource('p'),
  );
  const at = () => result.current as any;
  const seen: unknown[] = [];
  const look = () => {
    const p = at().page;
    seen.push({
      calls: calls.map(c => c.said),
      page: p && {
        novels: p.novels.map((n: any) => n.name),
        next: p.nextPage,
        loading: p.isLoading,
        error: p.error ?? null,
      },
    });
  };
  look();
  for (const [what, ...a] of steps) {
    await act(async () => {
      if (what === 'more') at().fetchNextPage();
      if (what === 'more twice') {
        at().fetchNextPage();
        at().fetchNextPage();
      }
      if (what === 'retry') at().retryPage();
      if (what === 'filter') at().setFilters(a[0] ? chosen : filters);
      if (what === 'reset') at().clearFilters(filters);
      if (what === 'search') at().searchSource(a[0]);
      if (what === 'clear') at().clearSearchResults();
      if (what === 'came') calls[a[0]].done(novels(a[1]));
      if (what === 'failed') calls[a[0]].fail(new Error(a[1]));
    });
    look();
  }
  return seen;
};

test('BRW-28 pages of a source and of its search', async () => {
  const browse: Step[] = [
    ['more'],
    ['came', 0, ['a', 'b']],
    ['more twice'],
    ['failed', 1, 'no network'],
    ['more'],
    ['retry'],
    ['came', 2, ['c']],
    ['reset'],
    ['filter', true],
    ['came', 3, ['d']],
    ['more'],
    ['filter', false],
    ['came', 4, ['late']],
    ['came', 5, ['e']],
    ['more'],
    ['came', 6, []],
    ['more'],
    ['retry'],
    ['filter', true],
    ['failed', 7, 'gone'],
    ['reset'],
    ['came', 8, []],
  ];
  const search: Step[] = [
    ['search', '  '],
    ['search', 'one'],
    ['search', 'one'],
    ['failed', 0, 'no network'],
    ['search', 'one'],
    ['came', 1, ['a']],
    ['more'],
    ['clear'],
    ['came', 2, ['late']],
    ['search', ' one '],
    ['came', 3, ['b']],
    ['search', ' one '],
    ['came', 4, []],
    ['more'],
    ['search', ''],
  ];
  rows.push({
    id: 'BRW-28',
    inputs: { browse, search },
    expected: {
      browse: await pages('browse', browse),
      search: await pages('search', search),
    },
  });
});

test('BRW-45 suggestions of a text filter', async () => {
  jest.useFakeTimers();
  clearFilterSuggestionsCache();
  const calls: Call[] = [];
  let now = 0;
  mockSuggest.mockImplementation((_p, _k, words) => call(calls, [words, now]));
  const steps: Step[] = [
    ['focus'],
    ['type', ' a '],
    ['wait', 300],
    ['type', 'ab'],
    ['wait', 249],
    ['type', 'abc'],
    ['wait', 249],
    ['wait', 1],
    ['came', 0, 8],
    ['type', ' abc '],
    ['wait', 300],
    ['type', 'abcd'],
    ['wait', 260],
    ['failed', 1],
    ['wait', 9000],
    ['type', 'abcde'],
    ['wait', 499],
    ['wait', 1],
    ['wait', 4999],
    ['wait', 1],
    ['came', 2, 2],
    ['type', 'abcdef'],
    ['wait', 999],
    ['wait', 1],
    ['type', 'abc'],
    ['came', 3, 3],
    ['type', 'xy'],
    ['wait', 1000],
    ['came', 4, 1],
    ['dismiss'],
    ['focus'],
    ['blur'],
    ['focus'],
    ['type', 'xyz'],
    ['wait', 250],
    ['came', 5, 0],
    ['type', '😀'],
    ['wait', 250],
  ];
  const { result, rerender } = renderHook(
    ({ query }: { query: string }) =>
      useFilterSuggestions('p', 'k', query, () => {}),
    { initialProps: { query: '' } },
  );
  const seen: unknown[] = [];
  for (const [what, ...a] of steps) {
    await act(async () => {
      if (what === 'type') result.current.onEdit();
      if (what === 'focus') result.current.onFocus();
      if (what === 'blur') result.current.onBlur();
      if (what === 'dismiss') result.current.dismiss();
      if (what === 'failed') calls[a[0]].fail(new Error('no network'));
      if (what === 'came') {
        calls[a[0]].done(
          Array.from({ length: a[1] }, (_, i) => ({
            label: `${calls[a[0]].said[0]} ${i}`,
            value: `${i}`,
          })),
        );
      }
    });
    if (what === 'type') rerender({ query: a[0] });
    if (what === 'wait') {
      for (let i = 0; i < a[0]; i++) {
        now += 1;
        await act(async () => jest.advanceTimersByTime(1));
      }
    }
    seen.push({
      calls: calls.map(c => c.said),
      shown: result.current.isVisible
        ? result.current.suggestions.map(o => o.label)
        : [],
    });
  }
  jest.useRealTimers();
  rows.push({ id: 'BRW-45', inputs: steps, expected: seen });
}, 60000);

const everywhere = async (
  limit: number | undefined,
  names: string[],
  steps: Step[],
) => {
  jest.useFakeTimers();
  mockLimit = limit;
  mockPlugins = names.map(n =>
    plugin(n.toLowerCase(), n, `https://${n.toLowerCase()}.example`),
  );
  const calls: Call[] = [];
  mockGetPlugin.mockImplementation((id: string) => ({
    id,
    searchNovels: (words: string, page: number) =>
      call(calls, [id, words, page]),
  }));
  const { result, rerender } = renderHook(
    ({ text, only }: { text: string; only: boolean }) =>
      useGlobalSearch({ defaultSearchText: text, hasResultsOnly: only }),
    { initialProps: { text: '', only: false } },
  );
  let leave = mockFocus!();
  let props = { text: '', only: false };
  const seen: unknown[] = [];
  for (const [what, ...a] of steps) {
    await act(async () => {
      if (what === 'came') calls[a[0]].done(novels(a[1]));
      if (what === 'failed') calls[a[0]].fail(new Error(a[1]));
      if (what === 'leave') leave();
      if (what === 'return') leave = mockFocus!();
    });
    if (what === 'type') props = { ...props, text: a[0] };
    if (what === 'only') props = { ...props, only: a[0] };
    rerender(props);
    // Whoever waits for a free place looks every 100 ms, so each step leaves time for that.
    const wait = what === 'wait' ? a[0] : what === 'type' ? 0 : 100;
    for (let i = 0; i < wait; i += 1) {
      await act(async () => jest.advanceTimersByTime(1));
    }
    seen.push({
      calls: calls.map(c => c.said),
      progress: Math.round(result.current.progress * names.length),
      rows: result.current.searchResults.map(r => [
        r.plugin.id,
        r.isLoading ? 'loading' : 'done',
        r.novels.map(n => n.name),
        r.error ?? null,
      ]),
    });
  }
  jest.useRealTimers();
  return seen;
};

test('SRC-02 to SRC-06 searching every source', async () => {
  const names = ['Delta', 'Alpha', 'Echo', 'Bravo', 'Charlie'];
  const scripts: Record<string, [number | undefined, Step[]]> = {
    'SRC-02': [
      3,
      [
        ['type', 'wo'],
        ['wait', 299],
        ['type', 'word'],
        ['wait', 299],
        ['wait', 1],
        ['came', 1, ['b1']],
        ['failed', 0, 'no network'],
        ['came', 2, []],
        ['came', 3, ['d1', 'd2']],
        ['came', 4, []],
      ],
    ],
    'SRC-03': [
      2,
      [
        ['type', 'one'],
        ['wait', 300],
        ['leave'],
        ['came', 0, ['a1']],
        ['wait', 500],
        ['return'],
        ['type', 'two'],
        ['wait', 300],
        ['failed', 1, 'late'],
        ['came', 3, ['two']],
        ['came', 2, ['late too']],
        ['came', 4, ['b2']],
        ['type', ''],
        ['wait', 400],
        ['type', 'two'],
        ['wait', 400],
        ['type', 'https://alpha.example/novel/1'],
        ['wait', 400],
      ],
    ],
    'SRC-04': [
      10,
      [
        ['type', 'word'],
        ['wait', 300],
        ['came', 4, ['e1']],
        ['came', 2, ['c1']],
        ['came', 0, []],
        ['failed', 1, 'no network'],
        ['came', 3, ['d1']],
      ],
    ],
    'SRC-06': [
      undefined,
      [
        ['type', 'word'],
        ['wait', 300],
        ['only', true],
        ['came', 0, []],
        ['came', 1, ['b1']],
        ['failed', 2, 'no network'],
        ['only', false],
      ],
    ],
  };
  for (const [id, [limit, steps]] of Object.entries(scripts)) {
    rows.push({
      id,
      inputs: { limit: limit ?? null, names, steps },
      expected: await everywhere(limit, names, steps),
    });
  }
}, 60000);

test('SRC-11 web addresses', () => {
  const one = plugin('one', 'One', 'https://one.example/');
  const two = plugin('two', 'Two', 'https://two.example');
  const again = plugin('again', 'Again', 'http://www.two.example/');
  const deep = plugin('deep', 'Deep', 'https://deep.example/novels/');
  const road = plugin('royalroad', 'Royal Road', 'https://www.royalroad.com/');
  const cases: [string, any[], string?][] = [
    ['https://one.example/fiction/1/title', [one]],
    ['  https://one.example/novel/1/  ', [one]],
    ['HTTP://WWW.One.example:80/novel/1?src=share#c1', [one]],
    ['https://one.example:8443/novel/1', [one]],
    ['https://one.example', [one]],
    ['https://one.example/novel/ü ü/"1"', [one]],
    ['https://one.example/a/./b/../c', [one]],
    ['https://one.example/a//b/', [one]],
    ['https:one.example/novel/1', [one]],
    ['https://user@one.example/novel/1', [one]],
    ['https:\\\\one.example\\novel\\1', [one]],
    ['https://two.example/novel/1', [one, two]],
    ['https://two.example/novel/1', [two, again]],
    ['https://one.example.evil.example/x', [one]],
    ['https://one.example/x', []],
    ['https://deep.example/novels/n/1/', [deep]],
    ['https://deep.example/novelsx/n/1', [deep]],
    ['https://deep.example/novels', [deep]],
    ['https://royalroad.com/fiction/21220/some-title/chapter/3', [road]],
    [
      'https://www.royalroad.com/fiction/21220/some-title',
      [road],
      'fiction/21220/kept',
    ],
    ['https://www.royalroad.com/profile/1', [road]],
    ['https://www.royalroad.com/fiction/12x', [road]],
    ['hello world', [one]],
    ['ftp://one.example/x', [one]],
    ['https://', [one]],
    ['https:// one.example/x', [one]],
    ['one.example/novel/1', [one]],
    ['', [one]],
  ];
  rows.push({
    id: 'SRC-11',
    inputs: cases,
    expected: cases.map(([text, all, stored]) => {
      mockPlugins = all;
      mockStored = stored ? { path: stored } : undefined;
      const r = resolveSharedUrl(text);
      return r && r.kind === 'novel' ? [r.pluginId, r.path] : (r?.kind ?? null);
    }),
  });
});

const own: any = {
  author: { type: 'Text', label: 'Author', value: 'me' },
  order: {
    type: 'Picker',
    label: 'Order',
    value: 'pop',
    options: [
      { label: 'Popular', value: 'pop' },
      { label: 'New', value: 'new' },
      { label: 'Third', value: 3 },
    ],
  },
  genres: {
    type: 'Checkbox',
    label: 'Genres',
    value: ['a'],
    options: [
      { label: 'Action', value: 'a' },
      { label: 'Both "b"', value: 'b' },
    ],
  },
  done: { type: 'Switch', label: 'Completed', value: false },
  tags: {
    type: 'XCheckbox',
    label: 'Tags',
    value: { include: ['x'] },
    options: [
      { label: 'Xeno', value: 'x' },
      { label: 'Yarn', value: 'y' },
    ],
  },
  words: { type: 'MultiText', label: 'Words', value: ['one'] },
};

test('BRW-37 to BRW-44 what the filter sheet hands on', async () => {
  const scripts: Record<string, Step[]> = {
    'BRW-37': [
      ['text', 'author', 'someone "else"'],
      ['filter'],
      ['text', 'author', ''],
      ['filter'],
    ],
    'BRW-38': [
      ['pick', 'order', 'New'],
      ['filter'],
      ['pick', 'order', 'Third'],
      ['filter'],
    ],
    'BRW-39': [
      ['open', 'genres'],
      ['tick', 'Both "b"'],
      ['filter'],
      ['tick', 'Action'],
      ['tick', 'Both "b"'],
      ['filter'],
    ],
    'BRW-40': [
      ['switch', 'Completed'],
      ['filter'],
      ['switch', 'Completed'],
      ['filter'],
    ],
    'BRW-41': [
      ['open', 'tags'],
      ['tick', 'Yarn'],
      ['filter'],
      ['tick', 'Yarn'],
      ['filter'],
      ['tick', 'Yarn'],
      ['tick', 'Xeno'],
      ['filter'],
      ['tick', 'Xeno'],
      ['filter'],
    ],
    'BRW-42': [
      ['add', ' two, three '],
      ['add', 'one'],
      ['paste', 'four\n\n five\nfour'],
      ['filter'],
      ['drop', 'one'],
      ['edit', 'four'],
      ['filter'],
    ],
    'BRW-43': [
      ['filter'],
      ['switch', 'Completed'],
      ['text', 'author', 'x'],
      ['filter'],
    ],
    'BRW-44': [
      ['switch', 'Completed'],
      ['text', 'author', 'x'],
      ['reset'],
      ['filter'],
    ],
  };
  for (const [id, steps] of Object.entries(scripts)) {
    const said: unknown[] = [];
    const view = render(
      <FilterBottomSheet
        filterSheetRef={{ current: null }}
        filters={own}
        pluginId="p"
        setFilters={f => said.push(['filter', f === own ? 'own' : f])}
        clearFilters={f => said.push(['reset', f === own ? 'own' : f])}
      />,
    );
    const field = (label: string) =>
      screen
        .UNSAFE_getAllByType(require('react-native-paper').TextInput)
        .find(t =>
          JSON.stringify((t.props.label as any).props.children).includes(label),
        )!;
    const press = (words: string | RegExp) =>
      fireEvent.press(screen.getByText(words));
    const seen: unknown[] = [];
    for (const [what, a, b] of steps) {
      const words = field('Words');
      if (what === 'text') act(() => field(own[a].label).props.onChangeText(b));
      if (what === 'pick') {
        fireEvent.press(field(own[a].label));
        press(`item ${b}`);
      }
      if (what === 'open') press(own[a].label);
      if (what === 'tick') press(new RegExp(`^${a}=`));
      if (what === 'switch') press(a);
      if (what === 'add') {
        act(() => words.props.onChangeText(a));
        act(() => field('Words').props.onSubmitEditing());
      }
      if (what === 'paste') act(() => words.props.onChangeText(a));
      if (what === 'drop') {
        fireEvent.press(screen.getByLabelText(`Remove ${a}`));
      }
      if (what === 'edit') fireEvent.press(screen.getByLabelText(`Edit ${a}`));
      if (what === 'filter') press('button Filter');
      if (what === 'reset') press('button Reset');
      seen.push({
        author:
          field('Author').props.value ?? field('Author').props.defaultValue,
        order: field('Order').props.value,
        ticks: screen
          .queryAllByText(/=(true|false|indeterminate)$/)
          .map(t => t.props.children),
        input: field('Words').props.value,
        chips: screen
          .queryAllByLabelText(/^Remove /)
          .map(t => t.props.accessibilityLabel.slice(7)),
      });
    }
    view.unmount();
    rows.push({
      id,
      inputs: { filters: JSON.stringify(own), steps },
      expected: { said, seen },
    });
  }
});

/** With LNB_REAL_SOURCES, a folder that parts/plugins/compare/reference.mjs wrote, those answers take the place of the made-up ones. */
const sources = (): { filters: any[]; lists: any[][] } => {
  const real = process.env.LNB_REAL_SOURCES;
  if (!real) {
    return {
      filters: [
        ...Object.values(own),
        { type: 'Text', label: 'Year', value: '' },
        {
          type: 'Picker',
          label: 'None fits',
          value: 'gone',
          options: [
            { label: 'All', value: '' },
            { label: '', value: 'x' },
          ],
        },
        {
          type: 'XCheckbox',
          label: 'Both lists',
          value: { include: ['a'], exclude: ['b'] },
          options: [
            { label: 'A', value: 'a' },
            { label: 'B', value: 'b' },
          ],
        },
        {
          type: 'CheckboxGroup',
          label: 'Unknown kind',
          value: [],
          options: [{ label: 'A', value: 'a' }],
        },
      ],
      lists: [
        [
          {
            name: 'Salt Road',
            path: '/salt',
            cover: 'https://one.example/salt.jpg',
          },
          { name: '  灯台守の\n時計  ', path: 'n/2?x=1&y=ü' },
          { name: 'Salt Road', path: '/salt', cover: '' },
          { name: 'حكاية الفانوس', path: '/fanous', cover: null },
        ],
      ],
    };
  }
  const kinds = new Map<string, any>();
  const loads = JSON.parse(fs.readFileSync(`${real}/loads.json`, 'utf8'));
  for (const p of Object.values<any>(loads)) {
    for (const f of Object.values(p.values?.filters ?? {})) {
      kinds.set(JSON.stringify(f), f);
    }
  }
  const lists: any[][] = [];
  for (const name of fs.readdirSync(`${real}/all-200`).sort()) {
    for (const s of JSON.parse(
      fs.readFileSync(`${real}/all-200/${name}`, 'utf8'),
    ).log) {
      const said = JSON.parse(s.out);
      if (
        ['popularNovels', 'searchNovels'].includes(s.method) &&
        said.ok?.length
      ) {
        // The app's plugin engine hands on no name as an empty one, which looks the same.
        lists.push(said.ok.map((n: any) => ({ ...n, name: n.name ?? '' })));
      }
    }
  }
  // Some groups have thousands of options, which take a while here, so LNB_PART, such as 2/4, records a part of them.
  const [part, of] = (process.env.LNB_PART ?? '1/1').split('/').map(Number);
  const bySize = [...kinds.values()].sort(
    (a, b) => (b.options?.length ?? 0) - (a.options?.length ?? 0),
  );
  return { filters: bySize.filter((_, i) => i % of === part - 1), lists };
};

test('BRW-27 the list of a source', async () => {
  const { lists } = sources();
  const expected: unknown[] = [];
  for (const list of lists) {
    mockGetPlugin.mockReturnValue({ popularNovels: async () => list });
    const view = renderHook(() => useBrowseSource('p', false));
    await act(() => Promise.resolve());
    expected.push(
      (view.result.current as any).page.novels.map((n: any) => [
        n.name,
        n.path,
        n.cover ?? null,
      ]),
    );
    view.unmount();
  }
  rows.push({ id: 'BRW-27', inputs: lists, expected });
}, 60000);

test('BRW-36 each filter in the sheet, first as it comes and then changed', () => {
  const { filters } = sources();
  const expected = filters.map(f => {
    const said: any[] = [];
    const view = render(
      <FilterBottomSheet
        filterSheetRef={{ current: null }}
        filters={{ f }}
        pluginId="p"
        setFilters={x => said.push(x)}
        clearFilters={() => {}}
      />,
    );
    const input = () =>
      screen.UNSAFE_queryAllByType(require('react-native-paper').TextInput)[0];
    const ticks = () => screen.queryAllByText(/=(true|false|indeterminate)$/);
    const look = () =>
      f.type === 'Switch'
        ? null
        : input()
          ? [
              input().props.value ?? input().props.defaultValue,
              screen
                .queryAllByLabelText(/^Remove /)
                .map(t => t.props.accessibilityLabel.slice(7)),
            ]
          : ticks().map(t => t.props.children);
    if (['Checkbox', 'XCheckbox'].includes(f.type)) {
      fireEvent.press(screen.getByText(f.label));
    }
    const seen = [look()];
    if (f.type === 'Text') act(() => input().props.onChangeText('a "b"'));
    if (f.type === 'Picker') {
      fireEvent.press(input());
      const last = screen.queryAllByText(/^item/).at(-1);
      if (last) fireEvent.press(last);
    }
    if (ticks().length) {
      fireEvent.press(ticks()[0]);
      fireEvent.press(ticks().at(-1)!);
    }
    if (ticks().length && f.type === 'XCheckbox') fireEvent.press(ticks()[0]);
    if (f.type === 'Switch') fireEvent.press(screen.getByText(f.label));
    if (f.type === 'MultiText') {
      act(() => input().props.onChangeText('one more'));
      act(() => input().props.onSubmitEditing());
    }
    seen.push(look());
    fireEvent.press(screen.getByText('button Filter'));
    view.unmount();
    return { seen, sent: said[0].f };
  });
  rows.push({
    id: 'BRW-36',
    inputs: filters.map(f => JSON.stringify({ f })),
    expected,
  });
}, 600000);

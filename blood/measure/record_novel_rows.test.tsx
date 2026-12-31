/**
 * Records what LNReader's own screens answer for the novel page's rows NOV-24, NOV-55 and NOV-68, in English, into
 * the file LNB_NOVEL_ROWS names, and the words its native rows are given into the file LNB_ROW_WORDS names, which
 * RecordChapterRows.kt reads.
 */
import fs from 'fs';
import React from 'react';
import { StyleSheet } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';

import PagePaginationControl from '@screens/novel/components/PagePaginationControl';
import JumpToChapterModal from '@screens/novel/components/JumpToChapterModal';
import { buildChapterRowFormat } from '@components/NativeChapterList/chapterListSync';
import NovelScreenButtonGroup from '@screens/novel/components/NovelScreenButtonGroup/NovelScreenButtonGroup';
import {
  computeNovelSchedule,
  dayFromYmd,
  startOfLocalDay,
} from '@services/updates/releaseSchedule';

const mockByNumber = jest.fn();
const mockTotal = { totalChapters: 12 as number | undefined };
const mockColors = new Proxy({} as Record<string, string>, {
  get: (_, k) => (k === 'primary' ? '#112233' : '#445566'),
});

jest.mock('@hooks/persisted', () => ({
  useAppSettings: () => ({}),
  useTheme: () => mockColors,
  useTracker: () => ({ tracker: undefined }),
  useTrackedNovel: () => ({ trackedNovel: undefined }),
}));
jest.mock('@hooks', () => ({
  useBoolean: () => ({ value: false, setTrue: jest.fn(), setFalse: jest.fn() }),
}));
jest.mock('@components/Context/LibraryContext', () => ({
  useLibraryActions: () => ({ refetchLibrary: jest.fn() }),
}));
jest.mock('@database/queries/ChapterQueries', () => ({
  getNovelChaptersByNumber: (...a: unknown[]) => mockByNumber(...a),
  getNovelChaptersByName: jest.fn().mockResolvedValue([]),
}));
jest.mock('@services/updates/novelSchedule', () => ({
  setNovelFetchInterval: jest.fn(),
}));
jest.mock('@database/queries/CategoryQueries', () => ({
  getCategoriesWithCount: jest.fn(),
}));
jest.mock('@database/queries/NovelQueries', () => ({
  updateNovelCategories: jest.fn(),
}));
jest.mock(
  '@screens/novel/components/NovelScreenButtonGroup/NextUpdateDialog',
  () => () => null,
);
// React's refresh plugin adds outside variables to a factory with a capitalised component in it.
jest.mock('@components/index', () => {
  const { createElement } = require('react');
  const { Text, View, Pressable } = require('react-native');
  const box = ({ children }: any) => createElement(View, null, children);
  const action = ({ title, onPress }: any) =>
    createElement(Pressable, { onPress }, createElement(Text, null, title));
  return {
    Dialog: {
      Root: box,
      Header: box,
      Title: Text,
      Description: Text,
      ScrollArea: box,
      Actions: box,
      Action: action,
    },
    SwitchItem: () => null,
  };
});
jest.mock('@legendapp/list/react-native', () => ({
  LegendList: ({ ListHeaderComponent }: any) => ListHeaderComponent,
}));
jest.mock('@screens/novel/NovelContext', () => ({
  useNovelValue: (k: string) => (k === 'chapters' ? [] : mockTotal),
  useNovelAction: () => jest.fn(),
}));

const rows: { id: string; inputs: unknown; expected: unknown }[] = [];
afterAll(() => {
  fs.writeFileSync(
    String(process.env.LNB_NOVEL_ROWS),
    rows.map(r => `${JSON.stringify(r)}\n`).join(''),
  );
});

const theme = mockColors as any;

it('writes the words of the native rows', () => {
  const f = buildChapterRowFormat({
    showChapterTitles: true,
    dateFormat: 'default',
    relativeTimestamps: true,
  });
  const lines = [
    [f.chapterTitleTemplate],
    [f.progressTemplate],
    [f.sameDay],
    [f.lastDay],
    [f.nextDay],
    f.lastWeek,
    f.nextWeek,
    f.monthsShort,
  ];
  fs.writeFileSync(
    String(process.env.LNB_ROW_WORDS),
    lines.map(l => `${l.join('\t')}\n`).join(''),
  );
});

it('NOV-55 page buttons for each open page', () => {
  const expected: Record<string, string[]> = {};
  const counts = [1, 2, 3, 4, 5, 6, 9];
  for (const count of counts) {
    for (let at = 0; at < count; at++) {
      const view = render(
        <PagePaginationControl
          pages={Array.from({ length: count }, (_, i) => `${i + 1}`)}
          currentPageIndex={at}
          onPageChange={jest.fn()}
          onOpenDrawer={jest.fn()}
          theme={theme}
        />,
      );
      expected[`${count}/${at + 1}`] = screen
        .getAllByText(/^(\d+|\.\.\.)$/)
        .map(t => {
          const active =
            StyleSheet.flatten(t.parent?.parent?.props.style)
              ?.backgroundColor === '#112233';
          return `${t.props.children}${active ? '*' : ''}`;
        });
      view.unmount();
    }
  }
  rows.push({ id: 'NOV-55', inputs: { counts }, expected });
});

it('NOV-68 the message for numbers outside the list', async () => {
  const expected: Record<string, string | null> = {};
  const totals = [12, 0];
  const typed = [
    '0',
    '13',
    '-3',
    '2.5',
    '',
    'twelve',
    '1',
    '12',
    ' 7 ',
    '5.0',
    '999',
  ];
  for (const total of totals) {
    for (const text of typed) {
      mockTotal.totalChapters = total;
      mockByNumber.mockClear().mockReturnValue(new Promise(() => {}));
      const view = render(
        <JumpToChapterModal
          hideModal={jest.fn()}
          modalVisible
          navigation={{} as any}
          novel={{ id: 1 } as any}
          chapterListRef={{ current: null }}
        />,
      );
      const field = view.UNSAFE_getByProps({
        returnKeyType: 'search',
        mode: 'outlined',
      });
      fireEvent(field, 'changeText', text);
      fireEvent.press(screen.getByText('Search'));
      await waitFor(() =>
        expect(
          mockByNumber.mock.calls.length || screen.queryAllByText(/\(/).length,
        ).toBeGreaterThan(0),
      );
      expected[`${total}/${text}`] = mockByNumber.mock.calls.length
        ? null
        : String(screen.getAllByText(/\(/)[0].props.children);
      view.unmount();
    }
  }
  rows.push({ id: 'NOV-68', inputs: { totals, typed }, expected });
});

it('NOV-24 the same releases give the same label', () => {
  const now = '2026-12-31T10:00:00.000Z';
  jest.useFakeTimers().setSystemTime(new Date(now));
  const today = dayFromYmd(2026, 12, 31);
  const at = (back: number) =>
    new Date(
      startOfLocalDay(today - back).getTime() + 9 * 3600_000,
    ).toISOString();
  const every = (gap: number, first: number, n = 20) =>
    Array.from({ length: n }, (_, i) => first + i * gap);
  const cases: {
    name: string;
    days: number[];
    status: string;
    fetchInterval: number;
  }[] = [
    { name: 'daily', days: every(1, 0), status: 'Ongoing', fetchInterval: 0 },
    {
      name: 'daily, silent for 9 days',
      days: every(1, 9),
      status: 'Ongoing',
      fetchInterval: 0,
    },
    {
      name: 'weekly, 3 days ago',
      days: every(7, 3),
      status: 'Ongoing',
      fetchInterval: 0,
    },
    {
      name: 'weekly, due today',
      days: every(7, 7),
      status: 'Ongoing',
      fetchInterval: 0,
    },
    {
      name: 'weekly, 2 days late',
      days: every(7, 9),
      status: 'Ongoing',
      fetchInterval: 0,
    },
    {
      name: 'every 14 days',
      days: every(14, 5),
      status: 'Ongoing',
      fetchInterval: 0,
    },
    {
      name: 'monthly',
      days: every(30, 12),
      status: 'Ongoing',
      fetchInterval: 0,
    },
    {
      name: 'twice a week',
      days: every(7, 1).flatMap(d => [d, d + 3]),
      status: 'Ongoing',
      fetchInterval: 0,
    },
    {
      name: 'stopped 200 days ago',
      days: every(7, 200),
      status: 'Ongoing',
      fetchInterval: 0,
    },
    { name: 'one chapter', days: [4], status: 'Ongoing', fetchInterval: 0 },
    { name: 'no dates', days: [], status: 'Ongoing', fetchInterval: 0 },
    {
      name: 'weekly, completed',
      days: every(7, 3),
      status: 'Completed',
      fetchInterval: 0,
    },
    {
      name: 'the person chose 5 days',
      days: every(7, 3),
      status: 'Ongoing',
      fetchInterval: -5,
    },
  ];
  const inputs = [];
  const expected: Record<string, string> = {};
  for (const c of cases) {
    const releases = c.days.map(at);
    const s = computeNovelSchedule(
      { fetchInterval: c.fetchInterval, nextUpdate: null, lastUpdatedAt: null },
      releases.map(releaseTime => ({ releaseTime, updatedTime: null }) as any),
      today,
    );
    const view = render(
      <NovelScreenButtonGroup
        novel={
          {
            id: 1,
            path: '/n',
            pluginId: 'p',
            name: 'N',
            inLibrary: true,
            isLocal: false,
            status: c.status,
            fetchInterval: s.fetchInterval,
            nextUpdate: startOfLocalDay(s.nextUpdate).toISOString(),
          } as any
        }
        theme={theme}
        handleTrackerSheet={jest.fn()}
        handleFollowNovel={jest.fn()}
      />,
    );
    const label = screen.getByText(/^(Soon|N\/A|\d+ days?)$/).props.children;
    expected[c.name] = `${s.fetchInterval} | ${label}`;
    inputs.push({
      name: c.name,
      releases,
      status: c.status,
      fetchInterval: c.fetchInterval,
    });
    view.unmount();
  }
  jest.useRealTimers();
  rows.push({ id: 'NOV-24', inputs: { now, novels: inputs }, expected });
});

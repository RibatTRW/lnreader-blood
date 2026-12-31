// Works LNReader's own settings and custom code screens, and records after each step what they stored and the page
// they show. Run it from the repository's root after `pnpm install`:
//   npx jest -c blood/parts/reader_settings/tools/jest.config.js
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ComponentType, ReactElement, ReactNode } from 'react';
import { StatusBar } from 'react-native';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Provider as PaperProvider } from 'react-native-paper';
import { type MMKV, useMMKV } from 'react-native-mmkv';
import {
  CHAPTER_GENERAL_SETTINGS as GENERAL,
  CHAPTER_READER_SETTINGS as READER,
  mergeChapterReaderSettings,
} from '@hooks/persisted/useSettings';
import { ThemeProvider } from '@hooks/persisted/useTheme';
import { ToggleColorButton } from '@components/Common/ToggleButton';
import DisplayTab from '@screens/settings/SettingsReaderScreen/tabs/DisplayTab';
import ThemeTab from '@screens/settings/SettingsReaderScreen/tabs/ThemeTab';
import NavigationTab from '@screens/settings/SettingsReaderScreen/tabs/NavigationTab';
import AccessibilityTab from '@screens/settings/SettingsReaderScreen/tabs/AccessibilityTab';
import SettingsReaderWebView from '@screens/settings/SettingsReaderScreen/components/SettingsReaderWebView';
import { dummyHTML } from '@screens/settings/SettingsCustomCodeScreen/Components/dummies';
import CustomCode from '@screens/settings/SettingsCustomCodeScreen';
import SnippetEditor, {
  SnippetEditorHandle,
} from '@screens/settings/SettingsCustomCodeScreen/SnippetEditor';
import ReaderBottomSheet from '@screens/reader/components/ReaderBottomSheet/ReaderBottomSheet';
import { shown } from './web_page';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

jest.mock('react-native-keyboard-controller', () =>
  jest.requireActual('react-native-keyboard-controller/jest'),
);
jest.mock('@utils/showToast', () => ({ showToast: () => {} }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: () => {} }),
}));
// The folders' indexes also brings accounts, downloads and plugins, which need a phone and have no part here.
jest.mock('@hooks', () => ({
  useBoolean: jest.requireActual('@hooks/common/useBoolean').default,
}));
jest.mock('@hooks/persisted', () => ({
  ...jest.requireActual('@hooks/persisted/useSettings'),
  ...jest.requireActual('@hooks/persisted/useTheme'),
}));

// The sheet over the reader, with the one tab whose switches are recorded.
jest.mock(
  '@components/BottomSheet/SheetTabView',
  () =>
    ({ renderScene }: { renderScene: (of: object) => ReactNode }) =>
      renderScene({ route: { key: 'generalTab' } }),
);
// It only draws the code; the steps give the editor its text themselves.
jest.mock(
  '@screens/settings/SettingsCustomCodeScreen/Components/CodeInput',
  () => () => null,
);

const lines: string[] = [];
const store: MMKV = renderHook(() => useMMKV()).result.current;
let Screen: ComponentType = DisplayTab;

const all = (ui: ReactNode) => (
  <GestureHandlerRootView>
    <ThemeProvider>
      <PaperProvider>{ui}</PaperProvider>
    </ThemeProvider>
  </GestureHandlerRootView>
);

let screen_: { unmount: () => void } | undefined;
const show = (ui: ReactElement) => {
  screen_?.unmount();
  screen_ = render(all(ui));
};

/** The page as the app that people have writes it; the renderer itself needs a developer's build. */
const Preview = () => {
  (globalThis as any).__DEV__ = false;
  try {
    return SettingsReaderWebView({});
  } finally {
    (globalThis as any).__DEV__ = true;
  }
};

/** Does one thing on a screen as a person finds it, and records what is left behind. */
const step = (name: string, work: () => void) => {
  show(<Screen />);
  work();
  show(<Preview />);
  lines.push(
    JSON.stringify({
      do: name,
      look: store.getString(READER) ?? '',
      ways: store.getString(GENERAL) ?? '',
      page: shown.html.replace(dummyHTML, '{{chapter}}'),
    }),
  );
};

const slide = (at: number, value: number) => {
  const slider = screen.getAllByTestId('native-slider')[at];
  act(() => slider.props.onValueChange(value));
  act(() => slider.props.onValueChangeFinished());
};
/** A row says its title and value as one label and hides its parts. */
const press = (words: string) => {
  const label = new RegExp(
    `^${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(, .*)?$`,
  );
  const [row] = screen.queryAllByLabelText(label);
  fireEvent.press(row ?? screen.getAllByText(words)[0]);
};
const pressLabel = (words: string, at = 0) =>
  fireEvent.press(screen.getAllByLabelText(words)[at]);
const pressTheme = (at: number) =>
  act(() => screen.UNSAFE_getAllByType(ToggleColorButton)[at].props.onPress());
const typeInto = (now: string, words: string) =>
  fireEvent.changeText(screen.getAllByDisplayValue(now)[0], words);
const color = (title: string, now: string, words: string) => {
  press(title);
  typeInto(now, words);
  press('Save');
};
const rule = (button: string, match: string, replacement?: string) => {
  press(button);
  const fields = screen.UNSAFE_getAllByType(require('react-native').TextInput);
  fireEvent.changeText(fields[0], match);
  if (replacement !== undefined) fireEvent.changeText(fields[1], replacement);
  press('Save');
};

const editor = (js: boolean, at: number, code: string, name?: string) => {
  let handle: SnippetEditorHandle | null = null;
  show(
    <SnippetEditor
      ref={h => {
        handle = h;
      }}
      language={js ? 'js' : 'css'}
      snippetIndex={at}
    />,
  );
  act(() => handle!.setCode(code));
  act(() => handle!.save());
  if (name === undefined) return;
  const fields = screen.UNSAFE_getAllByType(require('react-native').TextInput);
  fireEvent.changeText(fields[fields.length - 1], name);
  press('Save');
};

test('record', () => {
  Object.defineProperty(StatusBar, 'currentHeight', { value: 24 });

  step('start', () => {});
  step('size 20.3', () => slide(0, 20.3));
  step('line 1.64', () => slide(1, 1.64));
  step('padding 7', () => slide(2, 7));
  for (const [i, a] of ['Center', 'Justify', 'Right', 'Left'].entries()) {
    step(`align ${[1, 2, 3, 0][i]}`, () => pressLabel(a));
  }
  for (let i = 1; i < 10; i++) {
    step(`font ${i}`, () => {
      press('Font style');
      press(FONTS[i]);
    });
  }
  step('font 0', () => {
    press('Font style');
    press(FONTS[0]);
  });

  Screen = ThemeTab;
  for (let i = 0; i < 6; i++) step(`theme ${i}`, () => pressTheme(i));
  step('paper #ABC', () => color('Background color', '#000000', '#ABC'));
  step('keep', () => press('Save theme'));
  step('ink #12345678', () => color('Text color', '#FFFFFFB3', '#12345678'));
  step('keep', () => press('Save theme'));
  step('theme 1', () => pressTheme(1));
  step('forget', () => press('Delete theme'));
  step('paper', () => {
    press('Background color');
    press('Reset');
  });

  Screen = NavigationTab;
  const flips = (names: [string, string][]) => {
    for (const [key, words] of names) {
      step(`flip ${key}`, () => press(words));
    }
  };
  flips([['useVolumeButtons', 'Volume button scrolling']]);
  step('keys 0.5', () => typeInto('0.75', '0.5'));
  flips([
    ['invertVolumeButtons', 'Invert volume buttons'],
    ['verticalSeekbar', 'Vertical seekbar'],
    ['swipeGestures', 'Swipe between chapters'],
    ['tapToScroll', 'Tap to scroll'],
    ['pageReaderDisableAnimation', 'Disable reader animations'],
    ['infiniteScroll', 'Infinite scrolling'],
    ['pageReader', 'Paged reading (Experimental)'],
  ]);
  step('flip autoScroll', () => press('Auto-scroll'));
  step('every 2.5', () => typeInto('10', '2.5'));
  step('step 400', () => typeInto('1334', '400'));
  step('reset', () => press('Reset'));

  Screen = AccessibilityTab;
  flips([
    ['fullScreenMode', 'Fullscreen'],
    ['showScrollPercentage', 'Reading progress'],
    ['showBatteryAndTime', 'Battery & time'],
    ['keepScreenOn', 'Keep screen on'],
    ['bionicReading', 'Bionic reading'],
  ]);

  Screen = () => <ReaderBottomSheet bottomSheetRef={{ current: null }} />;
  for (const [key, words] of [
    ['removeExtraParagraphSpacing', 'Remove extra spacing'],
    ['keepScreenOn', 'Keep screen on'],
  ]) {
    step(`sheet ${key}`, () => press(words));
  }

  Screen = CustomCode as ComponentType;
  const wide = 'p { margin: 0 2em }\n';
  step('new css Wide', () => editor(false, -1, wide, ' Wide '));
  step('new js Hello', () => editor(true, -1, 'var a = "</script>";', 'Hello'));
  step('new js Boom', () => editor(true, -1, 'throw new Error(1)', 'Boom'));
  step('toggle js 1', () =>
    fireEvent(screen.getAllByLabelText('Boom').pop()!, 'press'),
  );
  step('edit js 0', () => editor(true, 0, "document.title = 'x';"));
  step('rename js 0', () => {
    fireEvent(screen.getAllByLabelText('Hello')[0], 'longPress');
    typeInto('Hello', '  Say "hi"  ');
    press('Save');
  });
  step('drop js 1', () => pressLabel('Delete', 2));

  const add = 'Add replacement';
  const cut = 'Add removal';
  step('replace left', () => rule(add, 'left', 'stayed'));
  step('replace 7', () => rule(add, '7', 'seven'));
  step('replace /a+/g', () => rule(add, '/a+/g', '$&!'));
  step('remove advert', () => rule(cut, 'An "advert".'));
  step('remove advert', () => rule(cut, 'An "advert".'));
  step('remove /x/i', () => rule(cut, '/x/i'));
  step('change replace 1', () => {
    pressLabel('Edit', 1);
    typeInto('left', 'gone');
    press('Save');
  });
  step('drop remove 0', () => pressLabel('Delete', 3));
  step('drop replace 0', () => pressLabel('Delete', 0));

  // What people bring from versions that had one field for each kind of code.
  const old = mergeChapterReaderSettings();
  const kept = { name: 'Mine', code: 'p {}', lang: 'css', active: true };
  for (const before of [
    { ...old, customCSS: ' p { margin: 0 }\n', epubUseCustomCSS: true },
    { theme: '#FFFFFF', customJS: 'a()', customCSS: '  ' },
    {
      ...old,
      customCSS: 'b {}',
      customJS: "alert('hi')",
      epubUseCustomJS: true,
      codeSnippetsCSS: [kept],
    },
    { ...old, customCSS: ' ', customJS: '\n' },
  ]) {
    act(() => store.set(READER, JSON.stringify(before)));
    step(`old ${JSON.stringify(before)}`, () => {});
  }

  writeFileSync(join(__dirname, '../fixtures/sample.txt'), dummyHTML);
  writeFileSync(
    join(__dirname, '../fixtures/flows.jsonl'),
    `${lines.join('\n')}\n`,
  );
});

const FONTS = [
  'Original',
  'Lora',
  'Nunito',
  'Noto Sans',
  'Open Sans',
  'Arbutus Slab',
  'Domine',
  'Lato',
  'PT Serif',
  'OpenDyslexic',
];

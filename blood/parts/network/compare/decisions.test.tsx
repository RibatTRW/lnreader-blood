/**
 * Not a test of the port: it writes the recording that `blood test` holds the port to. It asks
 * LNReader's own hidden page and site check to decide the steps in decisions.json, inside a checkout
 * of LNReader (README.md says how), and writes nothing when what it saw cannot be a whole recording.
 */
import { readFileSync, writeFileSync } from 'fs';

const FILE = process.env.DECISIONS as string;

let mockPrompt = true;
let mockBack: (() => void) | undefined;
let mockLog: string[] = [];

jest.mock('react-native-webview', () => {
  const React = require('react');
  const WebView = React.forwardRef((props: any, ref: any) => {
    React.useImperativeHandle(ref, () => ({
      injectJavaScript: (script: string) => props.onScript?.(script),
    }));
    return React.createElement('WebViewMock', { ...props, selfRef: ref });
  });
  return { __esModule: true, default: WebView };
});
jest.mock('react-native-paper', () => ({ ProgressBar: () => null }));
jest.mock('@components', () => ({
  Appbar: (props: any) => {
    mockBack = props.handleGoBack;
    return null;
  },
}));
jest.mock('@hooks/persisted', () => ({ useTheme: () => ({}) }));
jest.mock('@hooks/persisted/useUserAgent', () => ({
  getUserAgent: () => '',
}));
jest.mock('@hooks/persisted/useSettings', () => ({
  getSiteCheckPromptEnabled: () => mockPrompt,
}));
jest.mock('@i18n/translations', () => ({
  getString: (key: string, values?: { site?: string }) =>
    values?.site ? `site=${values.site}` : key,
}));

const flat = (script: string) => script.replace(/\s+/g, ' ').trim();

const play = async (steps: any[]) => {
  jest.resetModules();
  jest.useFakeTimers({ now: 1_000_000 });
  mockPrompt = true;
  const React = require('react');
  const { AppState } = require('react-native');
  const renderer = require('react-test-renderer');
  const hidden = require('@plugins/helpers/hiddenWebview');
  const checks = require('@plugins/helpers/challengeVerification');
  const HiddenHost = require('@components/HiddenWebViewHost').default;
  const CheckHost = require('@components/ChallengeVerificationHost').default;
  const act = renderer.act;
  AppState.currentState = 'active';

  let pages: any;
  let boxes: any;
  let page: any = null;
  let box: any = null;
  const found = (tree: any) =>
    tree?.root.findAll((n: any) => n.type === 'WebViewMock')[0];
  const keyOf = (node: any) => {
    let fiber = node._fiber;
    while (fiber && fiber.key == null) fiber = fiber.return;
    return Number(fiber.key);
  };
  const look = () => {
    const p = found(pages);
    const nextPage = p ? { id: keyOf(p), props: p.props } : null;
    if (page && page.id !== nextPage?.id) mockLog.push(`page gone ${page.id}`);
    if (nextPage && page?.id !== nextPage.id) {
      mockLog.push(
        `page ${nextPage.id} ${nextPage.props.source.uri} as "${nextPage.props.userAgent}"`,
      );
    }
    page = nextPage;
    const b = found(boxes);
    const nextBox = b ? { id: keyOf(b), props: b.props } : null;
    if (box && box.id !== nextBox?.id) mockLog.push(`check gone ${box.id}`);
    if (nextBox && box?.id !== nextBox.id) {
      const site = JSON.stringify(boxes.toJSON()).match(/site=([^"]*)/)?.[1];
      mockLog.push(
        `check ${nextBox.id} ${nextBox.props.source.uri} as "${nextBox.props.userAgent}" for ${site}`,
      );
    }
    box = nextBox;
  };
  const listen = (which: string, node: any) => {
    const ref = node.props.selfRef;
    ref.current.injectJavaScript = (script: string) =>
      mockLog.push(`${which} ${node.id} runs ${flat(script)}`);
  };

  const out: string[][] = [];
  for (const s of steps) {
    mockLog = [];
    if (page) listen('page', page);
    if (box) listen('check', box);
    const p = page && page.id === s.id ? page.props : null;
    const b = box && box.id === s.id ? box.props : null;
    await act(async () => {
      switch (s.do) {
        case 'host':
          if (s.on) {
            pages = renderer.create(React.createElement(HiddenHost));
            boxes = renderer.create(React.createElement(CheckHost));
          } else {
            pages.unmount();
            boxes.unmount();
            pages = boxes = undefined;
          }
          break;
        case 'want_page':
          try {
            hidden
              .fetchViaWebviewForSite(s.url, s.site, {
                waitForSelector: s.selector,
                timeoutMs: s.timeout_ms,
                settleMs: s.settle_ms,
                userAgent: s.user_agent,
              })
              .then(
                (r: any) =>
                  mockLog.push(
                    `answer ${s.ticket} ${r.ok} ${r.url} ${r.title} ${r.html}`,
                  ),
                (e: Error) =>
                  mockLog.push(`answer ${s.ticket} failed: ${e.message}`),
              );
          } catch (e) {
            mockLog.push(`answer ${s.ticket} failed: ${(e as Error).message}`);
          }
          break;
        case 'want_check':
          checks
            .requestChallengeVerification(s.url, s.user_agent)
            .then((passed: boolean) =>
              mockLog.push(`answer ${s.ticket} passed ${passed}`),
            );
          break;
        case 'unhelped':
          checks.noteSiteCheckDidNotHelp(s.url);
          break;
        case 'prompt':
          mockPrompt = s.on;
          break;
        case 'front':
          AppState.currentState = s.on ? 'active' : 'background';
          break;
        case 'wait':
          await jest.advanceTimersByTimeAsync(s.ms);
          break;
        case 'page_moved':
          p?.onNavigationStateChange({ url: s.url, loading: !!s.loading });
          break;
        case 'page_loaded':
          p?.onLoadEnd();
          break;
        case 'page_failed':
          p?.onError({ nativeEvent: { description: s.text } });
          break;
        case 'page_http_error':
          p?.onHttpError({
            nativeEvent: {
              statusCode: s.status,
              url: s.url,
              description: s.text,
            },
          });
          break;
        case 'page_said':
          p?.onMessage({ nativeEvent: { data: s.text } });
          break;
        case 'page_may_go':
          mockLog.push(
            `may go ${p ? p.onShouldStartLoadWithRequest({ url: s.url }) : false}`,
          );
          break;
        case 'check_loaded':
          b?.onLoadEnd();
          break;
        case 'check_said':
          b?.onMessage({ nativeEvent: { data: s.text } });
          break;
        case 'check_closed':
          if (b) mockBack?.();
          break;
        default:
          throw new Error(`no step ${s.do}`);
      }
    });
    look();
    // Promises and React settle in an order of their own, which nobody outside can see.
    out.push(mockLog.sort());
  }
  jest.useRealTimers();
  return out;
};

it('records a whole run of every scenario', async () => {
  const file = JSON.parse(readFileSync(FILE, 'utf8'));
  for (const s of file.scenarios) s.seen = await play(s.steps);
  const {
    isChallengeResponse,
  } = require('@plugins/helpers/challengeVerification');
  for (const r of file.responses) {
    r.challenge = await isChallengeResponse(
      new (globalThis as any).Response(r.body, {
        status: r.status,
        headers: r.headers,
      }),
    );
  }
  for (const s of file.scenarios) {
    expect(s.seen).toHaveLength(s.steps.length);
    // Some scenarios end while their last check is still open; every earlier caller got one answer.
    const asked = s.steps.flatMap((x: any) => (x.ticket ? [x.ticket] : []));
    const answered = s.seen
      .flat()
      .flatMap((x: string) => /^answer (\d+) /.exec(x)?.[1] ?? [])
      .map(Number);
    expect(answered).toHaveLength(new Set(answered).size);
    expect(answered).toEqual(expect.arrayContaining(asked.slice(0, -1)));
  }
  const decided = file.responses.map((r: any) => r.challenge);
  expect(new Set(decided)).toEqual(new Set([true, false]));
  writeFileSync(FILE, JSON.stringify(file, null, 1) + '\n');
}, 60_000);

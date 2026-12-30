# Comparing requests with LNReader

Both apps make the same calls to one local server, and every request byte and every answer is compared. The reference is LNReader `40443a6c`.

You need an Android emulator, Python 3, `brotli` and `zstd`. `10.0.2.2` is the emulator's name for your computer.

```bash
python3 parts/network/compare/serve.py /tmp/lnreader 18300 10.0.2.2   # run LNReader, stop it, then:
python3 parts/network/compare/serve.py /tmp/blood 18300 10.0.2.2      # run this app, then:
python3 parts/network/compare/compare.py /tmp/lnreader /tmp/blood
```

- **LNReader:** add the repository `http://10.0.2.2:18300/plugins.min.json`, install the "Compare" plugin and open it. That downloads the plugin's files and runs all calls. Wait until the server prints the last group.
- **This app:** build and install the `debug` kind, open it, and start the calls with adb. The second line repeats LNReader's plugin downloads.

```bash
probe=io.github.ribattrw.lnreaderblood.debug/io.github.ribattrw.lnreaderblood.network.ProbeReceiver
adb shell am broadcast -n $probe --es url http://10.0.2.2:18300/plan
adb shell am broadcast -n $probe --es url http://10.0.2.2:18300/downloads
```

Start both apps without cookies and cache: a cookie left from an earlier run changes every request. `answers.jsonl` and `wire.jsonl` in the output folders hold everything that was compared.

More for the same broadcast, in place of `/plan`:

| Path       | What it does                                        | In LNReader                   |
| ---------- | --------------------------------------------------- | ----------------------------- |
| `/open`    | opens the WebView screen                            | the globe button of "Compare" |
| `/kept`    | tells what that screen kept                         |                               |
| `/closing` | asks twice for a page whose site check never passes | search in "Compare"           |
| `/named`   | one request to a host that needs DNS                |                               |
| `/choose`  | sets a DNS provider and a user agent, and uses them |                               |

`packets.py` reads what the emulator's `-tcpdump` option captured, and names the plain DNS questions and the addresses called. Turn the emulator's Wi-Fi off first, because the capture holds only its other connection.

One difference stays:

LNReader's fault text for JSON that is not JSON comes from its JavaScript engine. This app names the same fault in other words.

Chromium repeats a request by itself when a kept connection was closed under it, so `/drop` arrives once or twice, in either app.

## Decisions

`decisions.json` holds the steps of 22 scenarios for the hidden page and the site check, 38 answers that are or are not site checks, and what LNReader decided for each. `blood test parts/network/rules` replays them. To record LNReader again, copy `decisions.test.tsx` into `src/components/__tests__/` of a checkout of `40443a6c`, and run there:

```bash
DECISIONS=/path/to/decisions.json pnpm exec jest --selectProjects rn decisions
```

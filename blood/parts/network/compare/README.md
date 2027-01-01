# Comparing requests with LNReader

Both apps make the same calls to one local server, and every request byte and every answer is compared. The reference is LNReader `40443a6c`.

You need an Android emulator, Python 3, `brotli` and `zstd`. `10.0.2.2` is the emulator's name for your computer.

```bash
python3 parts/network/compare/serve.py /tmp/lnreader 18300 10.0.2.2   # run LNReader, stop it, then:
python3 parts/network/compare/serve.py /tmp/blood 18300 10.0.2.2      # run this app, then:
python3 parts/network/compare/compare.py /tmp/lnreader /tmp/blood
```

Start both apps without cookies and cache: a cookie left from an earlier run changes every request. The server hands out `/plan` once, so start it again for another run. `compare.py` refuses a run that lacks an answer, has one twice, or has no saved files.

| Step                        | LNReader                                                                                            | This app, `debug` kind                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Save the plugin's two files | add the repository `http://10.0.2.2:18300/plugins.min.json` and install "Compare"                   | `/downloads`                                                        |
| Run all calls               | open "Compare" and wait for the server's last `group plan` line                                     | `/plan`                                                             |
| A check that never passes   | search `closing` in "Compare", and close the check when it opens                                    | `/closing`, the same                                                |
| User agent of the phone     | search `agent-default`, then open the globe in "Compare" and in the novel "Third"                   | `/agent-default`, `/open`, `/open-novel`                            |
| User agent of the person    | set `Mine/1.0` under Settings > Advanced, start the app again, search `agent-own`, open both globes | `/set-agent`, start again, `/agent-own`, `/open`, `/open-novel`     |
| Back to the phone's         | reset it there, start again, search `agent-reset`, open both globes                                 | `/reset-agent`, start again, `/agent-reset`, `/open`, `/open-novel` |

This app takes each path as a broadcast. Only the `debug` kind has the receiver.

```bash
probe=io.github.ribattrw.lnreaderblood.debug/io.github.ribattrw.lnreaderblood.network.ProbeReceiver
adb shell am broadcast -n $probe --es url http://10.0.2.2:18300/plan
```

After the steps, copy the saved files beside the recording, as `files/custom.js` and `files/custom.css`: from `files/Plugins/compare/` of LNReader's storage and from `cache/` of this app's.

More paths for this app alone:

| Path                            | What it does                                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------------- |
| `/kept`                         | tells what the WebView screen kept                                                             |
| `/named`                        | one request to a host that needs DNS                                                           |
| `/choose`                       | sets a DNS provider and asks for that host                                                     |
| `/frame`, `/picture`, `/script` | a check that passes and opens a page that never finishes loading; it closes within ten seconds |
| `/check`                        | a check that never finishes loading and passes after twelve seconds; it stays open until then  |

`packets.py` reads what the emulator's `-tcpdump` option captured, and names the plain DNS questions and the addresses called. Turn the emulator's Wi-Fi off first, because the capture holds only its other connection. Covers do not come from these paths: add a repository whose plugins have an `iconUrl` on a site nothing else asks for, start the app again after `/choose`, and open its Plugins page.

Two differences stay:

- LNReader's fault text for JSON that is not JSON comes from its JavaScript engine. This app names the same fault in other words.
- A brotli body that breaks off is empty here. In LNReader it is empty too until more has come than the window its server packed it with (512 KiB to 16 MiB as a rule); past that, LNReader hands over the windows that came whole. The recorded page is smaller than its window, so `/cut-br` is equal in both. Blood's brotli package has no decoder that gives a part. Broken gzip and zstd bodies are handed over in both.

`compare.py` also shows one request of this app alone, `/404?n=none`: its `/downloads` list saves a missing file, which LNReader's plugin has no call for. Give both apps the same DNS provider, because the fault text for an unknown host comes from it.

Chromium repeats a request by itself when a kept connection was closed under it, so `/drop` arrives once or twice, in either app; `compare.py` counts equal ones once.

## Screen appearance

Use `/open` and `/closing` for the two screens on the same emulator, at the same width, density and font scale. In LNReader, use the Compare plugin's globe and the `closing` search. The WebView menu should use the chosen language (for example, Spanish for the menu and its clear-data confirmation). The site-check title and hint have no non-English translation in the reference, so both apps use its English strings and fill the same site address. For a color comparison, choose the same non-default theme in both apps. Compare the app controls, not the content the site serves or Android's share sheet.

## Decisions

`decisions.json` holds the steps of 22 scenarios for the hidden page and the site check, 38 answers that are or are not site checks, and what LNReader decided for each. `blood test parts/network/rules` replays them. The check's script here also tells for how long the page has not been a check, so that a site that never finishes loading ends its check too. The test takes that out before it compares. To record LNReader again, copy `decisions.test.tsx` into `src/components/__tests__/` of a checkout of `40443a6c`, and run there:

```bash
DECISIONS=/path/to/decisions.json pnpm exec jest --selectProjects rn decisions
```

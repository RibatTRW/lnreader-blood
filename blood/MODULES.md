# Module map

Each part of the port owns one Blood package in `parts/<part>/` and one checklist in `parity/<part>.json`. A part edits only those two and the shared files listed at the end, so parts can be built at the same time.

| Folder                  | Owns                                                                                                                               | Builds on                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `parts/data`            | Tables, triggers, migrations, queries, settings store                                                                              |                                             |
| `parts/network`         | Requests, cookies, DNS over HTTPS, hidden page loader, site checks                                                                 |                                             |
| `parts/words`           | 35 languages, plurals, dates, right-to-left text                                                                                   |                                             |
| `parts/look`            | Themes, controls, covers, navigation, startup, text size. `parts/kit` draws them, and calls no Java so that a computer can test it | data, words, network                        |
| `parts/plugins`         | QuickJS, plugin manager, plugin storage and settings, the Browse tab's frame with its Plugins page                                 | network, data, look, words                  |
| `parts/library`         | Library, categories, updates, upcoming, history                                                                                    | data, look, words                           |
| `parts/novel`           | Novel page, chapter list, the days new chapters are expected                                                                       | data, look, words, plugins                  |
| `parts/browse`          | Sources, filters, global search, migration                                                                                         | plugins, novel, look, words                 |
| `parts/settings`        | Settings, statistics, More, About                                                                                                  | data, look, words, network                  |
| `parts/reader`          | Chapter reader, progress, infinite scroll                                                                                          | data, look, words, network, plugins, speech |
| `parts/reader_settings` | Reader appearance, custom CSS and JS                                                                                               | reader                                      |
| `parts/speech`          | Reading aloud, media controls                                                                                                      | data                                        |
| `parts/tasks`           | Task queue, updates, schedules, progress notifications                                                                             | data, plugins, words, look                  |
| `parts/downloads`       | Chapter downloads and offline files                                                                                                | tasks, novel                                |
| `parts/epub`            | EPUB import and export                                                                                                             | tasks, novel                                |
| `parts/backup`          | Local backup and restore, both ways with LNReader                                                                                  | tasks, settings, plugins                    |
| `parts/cloud_backup`    | Drive, WebDAV, S3, own server                                                                                                      | backup, network                             |
| `parts/trackers`        | Four trackers, the two Discover pages                                                                                              | data, look, words, network, novel, reader   |
| `parts/system`          | Widgets, app lock, links, crash reports                                                                                            | tasks, library, settings, novel             |

Work that is not a part has its own place too:

| Folder                               | Owns                                                                                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `measure/`                           | Recordings of the original LNReader, synthetic multilingual fixture, and the full-diff runner that compares rows against a target |
| `app/`                               | The library's entry points and the page of phone checks. `parts/look` owns `app/main.blood`: a part adds its pages there          |
| `bridge/`, `jni/`, `shell/`          | The two doors between Blood and Java, and the Android shell                                                                       |
| `tools/`, `build.sh`, `versions.env` | The build                                                                                                                         |
| `experiments/sqlite/`                | Blood's own SQLite, finished and compared with C SQLite. The app does not use it                                                  |

## Inside a part

```text
parts/<part>/
  package.blood        what it may use
  <part>.blood         fn call: the operations Java may ask for
  shell/java/          its Java, in package io.github.ribattrw.lnreaderblood.<part>
  shell/res/           its Android resources
  shell/assets/        files packed into the APK as they are
  shell/manifest.xml   its permissions, services and receivers
  shell/jars.txt       Java libraries it needs, each pinned by its SHA-256
  debug/               a manifest.xml and java/ that only the debug kind gets, such as a test receiver
```

The build picks up `shell/` by itself. Name resources and assets `<part>_...`, so two parts never collide. In a manifest, `${applicationId}` becomes the package ID of the kind being built; Android wants a provider's authority to be unique on the phone.

`parts/reader` draws no page of its own: LNReader's files in `assets/reader` stand in a WebView under Blood, and `app/readers.blood` lets the open readers share it.

`parts/reader_settings` draws the settings page, the sheet over the reader and custom code. Its preview is the reader's own page with LNReader's sample chapter, in the same WebView.

`parts/network/rules` holds what that part decides, apart from its Java, as a package of its own with its tests.

## Files several parts touch

Only these:

- `app/package.blood`: a capability a part adds to its own `package.blood` must be granted here too, one line each.
- `workspace.blood`: a part with a second package lists it here.
- `package.lock`: run `blood pkg lock` after changing any `package.blood`.
- `THIRD-PARTY-NOTICES.md`: every library or picture that is not our own.
- `BLOOD-ISSUES.md`: add your own section at the end when you meet a problem in Blood itself. When two parts add one at the same time, keep both.
- `measure/parts/<part>.jsonl`: per-part baseline recordings loaded directly by `measure/run_parity.py` (never merged into `measure/baseline/rows.jsonl`).

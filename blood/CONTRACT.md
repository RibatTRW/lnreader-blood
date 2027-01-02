# Contract between the parts

## Java asks Blood

`Native.call("part.name", bytes)` runs `part.call("name", bytes)` in Blood on the calling thread and returns its bytes. `Native.ask` is the same for text.

- `.None` from a part's `call` means it has no such operation, and Java gets an exception.
- An operation that can fail says so inside its answer. Structured answers are JSON made with `@derive(std.Json)`.
- Never call from the main thread. Use `Native.start`, which gives the thread a 64 MB stack: Blood keeps large values on the stack, and Android's usual 1 MB overflows.

## Blood asks Java

`bridge.call("part.name", bytes)` runs `Calls.call(String name, byte[] arg)` in Java package `io.github.ribattrw.lnreaderblood.<part>`. `bridge.ask` is the same for text. A Java exception becomes `bridge.Refused { why }`.

- `Calls` is found by name, so a part adds it without editing the shell.
- It runs on the thread that called. A thread Blood started itself is unknown to Java and is refused; start work from Java.
- Operations named `app.*` belong to the shell.
- In `blood test` on a computer there is no Java, and `bridge.call` is refused. `parts/data` made that change to `bridge/` itself, an exception to the rule in `MODULES.md` that a part edits only its own folders.
- There is no `R` class. Find a resource with `getIdentifier(name, type, Shell.PACKAGE)`; the installed package ID differs between kinds.

## Requests and pages

`parts/network/calls.blood` has every call. Each waits for its answer, so call them from a `Native.start` thread.

| LNReader                                                       | Here                                                                                                          |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `fetchApi`, `fetchText`, `downloadFile`, `fetchViaWebview`     | `fetch_api`, `fetch_text`, `download_file`, `fetch_via_webview`                                               |
| `fetch` without site checks, for trackers, updates and backups | `fetch`                                                                                                       |
| `navigate('WebviewScreen')`                                    | `open_web_page`; pass `keep_for` only for a plugin with `webStorageUtilized`                                  |
| `getUserAgent`, `setUserAgent`                                 | `user_agent`, `set_user_agent`                                                                                |
| the site check switch                                          | `site_checks`, `set_site_checks`                                                                              |
| the DNS over HTTPS setting                                     | `dns_provider`, `set_dns_provider`, and the list in `dns_providers`; it takes effect when the app next starts |
| a plugin's kept page storage                                   | `kept_storage`                                                                                                |

- `fetch` sends only the headers it is given. The other calls add what LNReader adds for plugins.
- `Init.timeout_ms` is the time limit LNReader sets with an `AbortController`: 15 s for a plugin's code, 5 s for a self-hosted backup's list, 2 s for its address check. Without it a request may wait for ever.
- An answer is held in memory whole, as in LNReader, and has no size limit. Save large files with `download_file`, which writes them as they arrive.
- A body that breaks off, or that `timeout_ms` cuts short, is handed over as far as it came, as in LNReader. A brotli body is the exception: it is empty here, where LNReader hands over the part of a large one that filled its decoder's window.
- Java that needs a picture from the web, as `Covers` does, asks `network.Http.picture`. A connection opened with Android's own classes ignores the chosen DNS provider and asks for the site's name in the open.
- `set_dns_provider` fails when the choice could not be saved. Do not start the app again then.
- `Failed.why` is LNReader's own message, because plugins show it and some compare it.
- These settings live in the Android preferences `lnreader_network` (`doh_provider`, `user_agent`, `site_check_prompt`), and kept page storage in `plugin_db` as `<plugin>_LocalStorage` and `<plugin>_SessionStorage`. Backup and settings go through the calls above.
- Requests, downloads and every WebView share Android's one cookie store.
- The site-check and WebView activities read `app.web_look` off the main thread for the app's selected palette and the shared LNReader strings, including their English fallback for missing translations. Those settings style the controls, not the website or Android's own dialogs.

## Plugins

`parts/plugins` runs plugin code in QuickJS on the thread that calls and waits for the answer, so call it from a `Native.start` thread. Its functions are in `answers.blood`: `popular`, `search`, `novel`, `novel_page`, `chapter`, `saved_page`, `suggestions`, `resolve_url` and `about`.

- `Failed.why` is the plugin's own message, which LNReader shows. An unknown plugin fails too, except in `resolve_url`, which answers the path.
- `Failed.code` and `Failed.status` are those of the plugin's error, or `.None`. LNReader's downloads try a chapter again when the code is `PluginError.RateLimited`'s text, `Too many requests (429). Please try again later.`, or the status is 429. Do not look for either in `why`, which a plugin words as it likes.
- `saved_page` makes the `index.html` of a downloaded chapter with LNReader's own Cheerio, and names the pictures to download beside it. When some fail, set their `error` to LNReader's `String(e)`, such as `Error: Failed to download: 404`, and ask again with them: it becomes the picture's `alt`.
- Each plugin has an engine of its own, and calls to one plugin wait for each other only while its code runs, not while it waits for a site. A call that computes for 60 seconds or takes the engine past 512 MB is stopped, and the plugin starts afresh with the next call. LNReader has no such limits.
- A plugin finds the modules it may `require` and React Native's calls for requests, addresses, events, aborting, blobs, forms, text, timers and streams. LNReader's plugins can also reach `XMLHttpRequest`, `WebSocket`, `alert`, idle callbacks and the classes for the screen and for performance. No public plugin uses those, and here they are undefined.
- `installed`, `install`, `update`, `uninstall`, `refresh` and `reload` are in `manager.blood`. Call `reload` after a restore: it drops installed plugins whose code did not come back and answers their IDs.
- Show a plugin's cover through `picture(id, url)`, which gives `Covers` an address that loads with the headers, method and body the plugin wants.
- The Browse tab is `plugins.Screens`. `parts/browse` draws its first page, Sources.
- Open a source, the search or a migration with `kit.Page`: `source` with `{"plugin","latest"}`, `globalSearch` with the words to search for, `migration` with a novel's ID. `parts/browse` opens the page `novel` with `{"pluginId","path","name","cover"}`, since the novel may not be stored yet, with an empty `cover` for one without a picture, and the trackers' cards open `BrowseAL` and `BrowseMal`.
- `parts/browse` only asks for a `MIGRATE_NOVEL` task, in the form LNReader stores. `main` hands it to `tasks.add`, and `parts/tasks` runs it.
- What plugins store is in the settings under `.Plugins`, as `<plugin>_DB_<key>`. Kept page storage belongs to `parts/network`.

## Background tasks

`parts/tasks` keeps LNReader's queue: its table, kinds, payloads and order. Java's `Keeper` runs what may start, in a data service while the app may hold one, and otherwise in a job that Android starts again.

- Add work with `tasks.add([payload])` from anywhere but `App.on`, where a page pushes the same request to its outbox. A payload is LNReader's JSON, such as `{"name":"UPDATE_LIBRARY"}`; `download_payloads` makes those of downloads, a hundred chapters in each. Rows written with `data.tasks.add` alone would wait until the next `tasks.kick`.
- Some kinds are done by other parts. Java calls `<part>.work` with the task's ID on a thread of its own: `downloads`, `epub`, `backup` or `cloud_backup`, as `parts/tasks/kinds.blood` names them. It answers `tasks.Ended` as JSON. A part that has no `work` yet lets the task fail and say so.
- While it works, it calls `tasks.progress`, `tasks.checkpoint` and `tasks.warn`. The first two fail with `tasks.Stopped` once the person paused or cancelled the task or Android took the time away: clean up and let it through.
- A checkpoint is any text of the part's own. Save one after every piece that should not be done twice. After a pause, a kill or Android's time limit the task starts again and finds it in the row. A library update differs from LNReader here on purpose: after Android stops it, it goes on with the novels left, because one that began again each time would never finish a large library. One that a person paused and resumed begins again, as in LNReader.
- A task cut off by a kill goes back into the queue when several of its kind may wait. One that runs alone, such as an update or a backup, is marked failed and says so, as in LNReader.
- `tasks.downloading` names the chapters that wait or are at work, for the marks in chapter lists. While the app is open, the news code `TASKS` brings the whole list at every change, and once more after `bridge.ask("tasks.watch", "")`. `app/main.blood` hands it to the Task Queue page, and its length to the More page; a page that wants it too adds itself there.
- `bridge.ask("tasks.schedule", "<hours>")` sets the updates by the clock: 12, 24, 48, 72 or 168, and 0 for none. The app sets it again when it starts, because a force stop takes it away. The settings page only stores `automaticLibraryUpdateIntervalHours` and `updateLibraryOnLaunch`; `tasks.Page.chosen` sees the change and sets the clock or starts an update, as LNReader does.
- A job of another part that adds tasks goes through Java's `tasks.Calls.queue`, so that it never runs between two steps of the queue. `tasks.Calls.first` asks for notifications once before the first work by the clock.
- `tasks.books` opens the library, the tasks and the settings together for the body of a task in another part.
- The Task Queue page is `kit.Page { name: "task queue" }`.

## Backups

- `parts/backup` writes and reads LNReader's backup file. `zip.Archive` and `zip.Writer` read and write the zip, in pieces, so size does not matter; a backup opened in place may be a document of another app.
- `backup.work` does the tasks `LOCAL_BACKUP` and `LOCAL_RESTORE`. `cloud_backup.work` makes and reads the same files for the eight kinds of Drive, WebDAV, S3 and a server of one's own. The page hands a remote row over in `backup.Page.far`, and `app/main.blood` opens that place's dialog.
- `bridge.ask("backup.schedule", "{\"hours\":24}")` sets automatic backups by the clock, 0 for none, and stores the choice only once Android took it; the news code `BACKUP` then tells the page. The app sets the clock again when it starts, as for updates.
- The dialogs of `cloud_backup` talk to a server only through their jobs, which `app/main.blood` takes with the other pages' and the news code `CLOUD` answers. A late answer to a dialog that has moved on is dropped.
- A password or secret key goes to Android's keystore through `Vault` in `parts/cloud_backup/wire.blood`, never into the settings, a log or a message. A task carries only the number of the connection it was made for, and fails when another was stored since.
- Java calls `backup.due` when the time has come. It makes the file and answers with the task to add.
- A setting that belongs to one phone or holds a password is named in `parts/backup/options.blood`, `KEPT_BACK`. Those are LNReader's own; it does back up the sign-ins to the trackers, and so does this app. Add a new one there.

## The screen

- `BloodView` runs the app on one thread. Everything in `app.Host` belongs to that thread.
- `App.on` may not call out. Push the operation's name to `App.outbox`; it is sent after the message is handled.
- News for the screen arrives with `BloodView.postEvent(code, bytes)` from any thread. Codes are in `Shell.java` and `app/main.blood`, and must match.
- Before the first screen Blood asks for the steps `data`, `plugins` and `tasks`, one after another, in LNReader's order and with its limits: ten seconds each for the last two, none for the database. `library` and `refresh` follow beside the screen. A part that owns a step starts it in `parts/look`'s `Startup.java`, on a thread of its own, and answers with `Startup.done`. A failed step shows the error screen. The step `data` creates or upgrades the library, so a screen or a later step finds it ready.
- The splash stays until Blood presents a screen, and up to two and a half seconds longer while the library loads. When ten seconds pass after the steps without a frame, the shell says in words that nothing was drawn. The view's surface is black before that.
- Android's text size setting reaches Blood as `ui.android.EV_TEXT_SCALE`. `Look.sp` applies it: draw text through `kit`, never with a size of your own.
- Take every text of LNReader's from `Look.tr`, such as `l.tr(.Common_Back)`, and plurals and dates from `Look.words`. `main` opens the language when the app starts, so a new choice shows from the next start, as in LNReader.
- A right-to-left language turns the whole screen around: `Shell.draw` sets the direction, and rows, paddings and alignments follow. In a box, `left` means where a line starts, also in `Look.edges`. Ask `Look.rtl` only where the screen's own sides count: a rectangle from `rect_of`, a touch's `x`, corner radii, and arrows that point back or on. A pan's `dx` is already turned: it grows towards the next page.
- Draw with `kit`. A page takes the `Look` for its colors, sizes and edges, and leaves `Look.foot` free at its end.
- A finger's pan arrives as a wheel event. A control that answers one reads `Look.pan`, answers only its own axis, and treats `Phase.Stop` as if the pan never happened.
- A control that a finger drags up or down sets `Look.grab` while it handles the touch down, so that the page under it does not scroll.
- Pages list the covers in sight with `Covers.show` every frame. The host holds 16 MiB of pictures; covers get 13.
- Open a page with `kit.Go.Open`, and answer Back in the topmost layer as the Escape key.
- A page of a part is drawn and fed in `app/main.blood`, as those of `parts/library` are, and its dialogs and sheets in the last argument of `Shell.draw`, which stands above the page and the bar. It may not call out either: it lists what it wants (`jobs`, `tasks`, `goes`, `says`), and the host carries that out after each event. What it shows it reads in `refresh`, when `data.version`, its settings or the day changed.
- A page with something for Back to leave first, such as a selection, sets `Shell.inner_back` and hears `Want.Left`. A tab pressed again arrives as `Want.Again`.
- A long press is a press of the right button: answer it with `on_right_click`. `kit.Rest` makes it from the resting finger, and the page says so in `App.held`, so that the lift is no press.
- `MainActivity` is `singleTop`, so the app's icon brings back the screen the person left, such as a site check. `singleTask` would close every screen above the main one. An intent that must reach `MainActivity` needs `FLAG_ACTIVITY_CLEAR_TOP`, and closes those screens.

## The reader

- Open a chapter with `kit.Page { name: "reader", arg: "<chapter id>" }`. The chapter and its novel must be in the library's tables. History, updates and the round Resume button use `kit.shortcut(id)` instead: LNReader leaves out there how many pages of chapters the source has, and the reader then stops at the end of the page it is in.
- A link in a chapter to a novel opens `kit.Page { name: "novel" }` with `{"pluginId","path"}` as JSON in `arg`. The button for settings opens the sheet of `parts/reader_settings` over the chapter; the page `reader_settings` is the one LNReader has under More, Settings, and `custom code` the list of snippets and rules.
- The page is LNReader's own, with its scripts and styles unchanged, in one WebView that `Layers.java` puts under Blood's view. Blood leaves the place clear where the page shows, and tells Java with `reader.cover` which touches are Blood's.
- `parts/reader/model.blood` decides, `draw.blood` draws, and `work.blood` does what takes time as `reader.*` jobs beside the screen. The page's messages reach `Reader.told_by_page`. Those of reading aloud become `speech.Want`s, which `main` carries to `speech.Player`.
- Changed settings under `CHAPTER_READER_SETTINGS` and `CHAPTER_GENERAL_SETTINGS` reach an open page by themselves. A person's changed script or styles wait for the next chapter, as in LNReader.
- People's scripts and styles depend on the page's HTML, names and order. `page_tests.blood` compares the page with LNReader's to the byte.
- The one WebView also shows the preview of the settings page and the example of a snippet. `app/readers.blood` decides who has it: a page's messages carry a document number, and `reader.SHARE` numbers belong to one user of the view each. `reader.load` takes `above` and `below`, the space left free over and under the page.
- Change these settings with `Prefs.put`: when nothing is stored yet, it starts from LNReader's first values. The pages of `parts/reader_settings` write through `write_look` in `saved.blood` and `write_ways` in `screens.blood`, which also add what an older saved object lacks where LNReader's own pages do.
- What formats, colours and checks a snippet runs in a hidden page of its own that reaches no network and none of the app's calls. Its answers arrive as the event `ADJUST`.
- A chapter is somebody else's page: it may only save pictures from the web and from downloaded chapters.

## Reading aloud

- `speech.Player` in `parts/speech/player.blood` decides what is spoken, for the whole app. `App.speak` in `app/readers.blood` brings it what the readers and the settings' preview want, and brings each of them its own news back. Nothing of it calls out: what Android has to do waits in `Player.ops`.
- One reader speaks at a time. A `Load` takes the speech over, and the one before hears that it ended.
- Java's events arrive as `SPEECH`. The engine's news carry the number of their paragraph, so that those of an older one count for nothing.
- The paragraphs come from the page while it is in sight. The next chapter's come from `speech.queue`, since a page does nothing while the screen is off; both give the same ones, which the page's highlight relies on.
- Android gives a headset's keys to the app whose own sound played last, and a voice is the sound of its engine's app. `Speaker` therefore plays a moment of silence of its own when speech takes the sound or gets it back. LNReader does not, and a headset does nothing there.
- Speech ends when Android destroys the activity, because Blood's state lives with it. Leaving the app or turning the screen off does not do that.

## Pages of several parts

A page opens with `kit.Go.Open(kit.Page { name, arg })`, whichever part draws it. Until that part is built the app says that the page is missing.

| `name`         | `arg`                                                                      | Drawn by         |
| -------------- | -------------------------------------------------------------------------- | ---------------- |
| `novel`        | the novel's ID, or `novel.Wanted` as JSON for one the library may not have | `parts/novel`    |
| `reader`       | the chapter's ID, or `kit.shortcut` of it, as "The reader" says            | `parts/reader`   |
| `globalSearch` | what to search for                                                         | `parts/browse`   |
| `migration`    | the novel's ID                                                             | `parts/browse`   |
| `categories`   |                                                                            | `parts/library`  |
| `tracking`     |                                                                            | `parts/trackers` |
| `BrowseAL`     |                                                                            | `parts/trackers` |
| `BrowseMal`    |                                                                            | `parts/trackers` |

## The novel page

- `novel.Pages` holds every open novel page. What it wants done is in `goes`, `says`, `calls` and `jobs`; `main` empties these after each message and each reading.
- A `Job` changes the library, a file or a source. In Java, `novel.work` runs them one after another on one thread beside the screen. `novel.start` takes those `Do.is_slow` names, which wait for a site or a file, and runs each on a thread of its own. The answer is the same `Job`, and comes back as the news `NOVEL`.
- `schedule.update(db, id, found, manual)` works out when a novel's next chapters are expected. Call it after every check of a source, as `services/updates` does in LNReader; `schedule.is_due` says whether an update of the library looks at a novel.
- `next_ones` picks the chapters that "Next 5" and downloading ahead mean, and `queue` puts them into `data.tasks` with LNReader's payload. `main` calls `tasks.kick` when a job ends, and `parts/tasks` runs them.
- `Covers` takes two prefixes before an address: `whole:` for a picture that is not cropped, and `back:` for one in the shape of the space behind the novel's details.

## Trackers

- `trackers.Pages` holds the page Tracking, the two Discover pages and the dialogs of the novel's tracker sheet. What it wants done is in `jobs`, `calls`, `goes` and `says`; `main` empties these after each event.
- The sheet belongs to `parts/novel`. A press on a tracker there ends in `novel.Pages.ties`, which `main` hands to `trackers.Pages.tie`.
- `parts/reader` lists a chapter that was read to its end in `Reader.ended`. `app/readers.blood` hands it to `trackers.Pages.read`, which tells every linked tracker that is behind it.
- Changes of one tracker run one after another, and those of different trackers beside each other. A job carries its sign-in, and its answer comes back without it, except for a new one.
- The browser comes back from AniList and MyAnimeList to `lnreaderblood://tracker/AL` and `lnreaderblood://tracker/MAL`. The app takes such an address only while it waits for one, and stops waiting when it is in front again.
- The app's IDs at both services are in `versions.env`. Without one the page says that the client ID is missing. Kitsu and MangaUpdates need none.

## Widgets, lock, links and crashes

- Java draws the widgets, and `system.snapshot` decides every word, number and row in them. `system.widgets` answers it as JSON. Nothing of the library is in that while incognito is on.
- The app sends `system.sync` with `soon` after the library, the history or the updates changed, which waits three seconds for more changes, and with `now` where a widget must not lag. `tasks.updating` tells the widgets how far a library update is, and `""` without one or when it has stood still for twenty minutes.
- Java tells the screen what happened as the news `SYSTEM`, a `system.News` as JSON. Its `op` is `arrived`, `back` with the milliseconds away in `gone`, `unlock`, `release` or `report`.
- `DoorActivity` takes `lnreader://widget/…`, `lnreader://repo/add` and shared text, and hands them to `MainActivity`. What came waits in Java, and `arrived` says so. Blood asks for it with `system.arrived` once the first screen is there and the app is not locked, and gets a `system.News` whose `op` is `link` or `share` with the `text`. `App.open_arrived` opens what it names.
- While `App.is_shut()` only the lock's page is drawn, and the readers, dialogs and sheets are neither shown nor touched. `system.Stage` hides the reader's web page and the app's other Android screens, such as a site check, and brings the one on top back after the lock.
- An error the app goes on after is sent to `system.error` with its `source` and `words`. The crash report lists the last twenty. `system.crash` answers the crash of the last run, which the next start shows before anything else.
- The update check asks for the newest release of this app's own repository.

## Storage

- `data.Db` is the only way to SQLite. Open one per piece of work, close it, and never share it between threads.
- `data.open_library`, `data.settings.open` and `data.tasks.open` open the library, the settings and the background tasks. The first opening after the app starts creates or upgrades that database while other threads wait.
- Ask through the functions of `parts/data`, such as `data.novels.add`. Where none fits, add one there rather than SQL in another part.
- Text from a person, a site or a file goes into `?` parameters, never into the SQL. `Db.run` takes no parameters and is for fixed statements.
- Changes that belong together go into one `Db.write`: all of it is stored, or after a failure or a crash none of it. It waits while another connection writes, so nothing slow, such as a download, belongs inside.
- `data.version(tables)` goes up when a commit changed those tables. A screen compares it with the number it saw, and reads again.
- Databases use write-ahead logging: `Db.open` turns it on, and refuses a database that cannot use it. A commit survives the app being killed.
- Settings keep LNReader's keys and JSON texts, so its backup files fit. Those of plugins are in the store `.Plugins`.
- A page changes a setting in the open copy, `Shell.prefs`, which `parts/look` stores after each event. Work beside the screen, such as a restore, writes through `data.settings`; `parts/look` sees that at the next event and reads all of them again.
- `data.storage.folders` says where novels and plugins go. Ask it when the app starts: it also gives a file its name back that `put_file` had moved aside when the app was killed.
- `data.storage.put_file` copies a file into a folder the person picked without risking the old one.
- A flag or a count in `data.Novel` and `data.Chapter` can be `.None`, as in LNReader's tables. Show that as false or 0, and give it back unchanged.
- `data.chapters.mark_previous_read` follows the reading order. LNReader goes by ID and can mark the wrong chapters, so NOV-80 and NOV-81 differ on purpose.
- `app.files_dir` names the app's own folder. Keep everything under it: Android's backup covers it.

## Settings

- `parts/settings` draws every page `settings.owns` names, and the rows that lead to other parts. A page has one name, whichever part opens it. A part gives its page the name its row already opens, such as `task queue` or `custom code`; the page for a search in all sources is `globalSearch`.
- A setting is saved under LNReader's key as soon as it is chosen. The part it is about reads it from `Shell.prefs`, or from `data.settings` beside the screen, and does what it says.
- After a repository changes, `settings.Pages.renew` is set, and `main` hands it to `plugins.Screens.renew`, which reads the repositories again.
- `build.sh` writes the kind of build, its commit and its date to the asset `settings_build.txt`, which About and the crash report show.

## Parity

- The reference is LNReader `40443a6c`. Match its behavior, including what looks odd.
- Fix a fault only when it loses or changes a person's data or gets in their way, and mark that row `differs` with the reason.
- A row in `parity/<part>.json` is `open`, `passed` with its `evidence`, `differs` or `blocked` with its `reason`. It passes when its own `check` was run, not when the code exists. `tools/checklist.py` refuses a row lost from or added to `parity/ids.txt`, and a row without its `function`, `source` or `check`.
- Baseline recording is split: `measure/` holds the baseline for rows that LNReader's code can produce without screens. For every row marked `status: "unrecorded"` in `measure/baseline/rows.jsonl` (screen flows and rows needing only what that part can supply), the owning part named by `recorded_by` adds its recorded `{id, expected}` JSONL rows in `measure/parts/<part>.jsonl` from the original LNReader `40443a6c` on an emulator before building them; `measure/run_parity.py` loads `measure/parts/*.jsonl` directly (never merged back into `measure/baseline/rows.jsonl`).
- Third-party plugins and people's custom CSS and JS run unchanged.
- Never commit novel text or covers from public sites. Make up pages of the same shape.

## Permissions

The shell declares only what LNReader itself declares. LNReader's libraries add more: vibration, start after boot, biometrics, storage up to Android 12. The part that needs one adds it in its own `shell/manifest.xml`.
`READ_MEDIA_IMAGES` and `DETECT_SCREEN_CAPTURE` stay out.

## Problems in Blood

Every part adds the faults and gaps it meets in Blood itself to `BLOOD-ISSUES.md`, with the version, what happened and how to reproduce it. Add them there only; reporting them to Blood is a separate, later step.

## Versions

Blood is pinned to 0.0.30 in `workspace.blood` and `versions.env`, and `build.sh` refuses any other. `jni/` is a copy from that release, which offers it only inside its own workspace.

Blood 0.0.30 refuses to work in a folder pinned to an older version, such as a branch that still has 0.0.28. In a checkout you trust, put `BLOOD_TOOLCHAIN=0.0.28` before the command until the branch is rebased. An installed 0.0.28 works in both: it hands over to 0.0.30 where that is pinned and installed.

Since 0.0.29 a field with the `.Number` keyboard tells Android that it takes whole numbers, as LNReader's `number-pad` does. Google's keyboard still draws the key for the decimal point there, but the key types nothing. Use `.Decimal` where LNReader has `decimal-pad` or `numeric`.

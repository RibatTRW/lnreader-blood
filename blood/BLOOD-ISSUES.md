# Problems found in Blood

Faults and gaps in Blood itself that this port ran into, kept so they can be reported to Blood when the port is done. Nothing here has been reported yet.

Add yours when you hit it, not later: give the Blood version, what happened, how to reproduce it, and what this app does instead. Say so when you have not found the cause. A mistake of our own does not belong here.

## The `jni` package cannot be used from a release

- **Blood:** 0.0.28, Linux x86_64
- **What happened:** `blood pkg lock` accepts `jni` as one of Blood's own packages, then `blood check` refuses 54 definitions inside it. The first reads: "`jni.JniEnv.from_raw` needs `std.Unsafe` (`.Unsafe`), which an external dependency may never hold".
- **Reproduce:** `blood new demo`, add `deps: [Dep { name: "jni", source: .Blood, allow_ffi: true }]` to `package.blood`, then run `blood pkg lock` and `blood check`.
- **What we do:** keep a copy in `jni/`, where it counts as a local package.

## The Android drawing host has to be copied by hand

- **Blood:** 0.0.28
- **What happened:** `ui.android` ships its C and Java host inside the package, but an app cannot name those files from the locked package. Its README tells the app to copy them. The copy must then be kept in step with the locked version.
- **Reproduce:** follow "Embedding in an Activity" in the `ui.android` README: `c_sources` has to point at your own copy of `host/`.
- **What we do:** `build.sh` reads the package's hash from `package.lock` and copies the files out of Blood's cache on every build.

## C sources cannot be limited to Android

- **Blood:** 0.0.28, Linux x86_64
- **What happened:** `Ffi` has `common`, `macos`, `linux` and `windows` sections, but none for Android. The Android host must therefore go in `common`, and any test in the same package fails to build on a computer: "fatal error: 'android/choreographer.h' file not found".
- **Reproduce:** add a file with `test "one" { assert true }` to `app/` and run `blood test`.
- **What we do:** keep tests out of `app/`. Code that needs a test goes in another package.

## `BloodView` does not say when drawing fails or starts

- **Blood:** 0.0.28
- **What happened:** when the native window cannot be set up, or `blood_android_open` returns 0, no frame ever comes and the Activity is not told. We ran the second case and read the first in `BloodView.java`. There is no signal for the first frame either, and the view is black until then, also in light mode.
- **Reproduce:** return 0 from `blood_android_open` and open the app. For the black start, open a light app without a splash and record the screen.
- **What we do:** Blood code calls Java after its first shown frame. The splash stays until that call, or for ten seconds, and then a message says that nothing was drawn.

## No Android build for x86_64

- **Blood:** 0.0.28
- **What happened:** `android-arm64` is the only Android target, and names such as `android-x86_64` and `x86_64-linux-android` are answered with "unrecognized target". Google's Android 9 emulator images run only Intel libraries on an Intel computer, so the oldest Android that Blood supports cannot be tested there.
- **Reproduce:** `blood build app.main --target android-x86_64 --emit cdylib -o libapp.so`
- **What we do:** test on newer emulators, which translate ARM code, and on a phone. `tools/api_floor.py` refuses Java calls that are too new.

## Making a folder and writing a file fail under an emulator's ARM translation

- **Blood:** 0.0.28, Android 15 x86_64 emulator
- **What happened:** `std.sys.Fs.make_dir_all` fails with "File exists". The same APK passes on an ARM64 phone, so the cause may be the emulator's translation and not Blood. `std.sys.Fs.write` fails there too, with "Invalid argument", after the file is complete: a system call trace shows its last step, opening the folder, with `O_DIRECT` in place of `O_DIRECTORY`. That flag's number on ARM (0x4000) is `O_DIRECT` on Intel, so it seems to be passed on untranslated. We have not traced `make_dir_all`.
- **Reproduce:** run the `folders` check from `README.md` on that emulator.
- **What we do:** prove file and folder behavior on a real ARM64 device. `parts/data` makes its folder only when it is not there yet, and `parts/plugins` makes one folder at a time.

## The clock does not say what part of a zone's offset is summer time

- **Blood:** 0.0.28
- **What happened:** `std.sys.Clock.zone_offset` gives one number for a time. LNReader's engine Hermes uses the zone's present standard offset for every year and adds summer time to it, which needs the two apart.
- **Reproduce:** `blood show --docs std.sys.Clock` lists no call for either.
- **What we do:** `parts/words/c/zone.c` asks the C library for both.

## A control cannot tell which part of a pan it is answering

- **Blood:** 0.0.28
- **What happened:** a finger's pan reaches `on_input` as wheel events. The host event says whether the pan began, ended, was cancelled or coasts, and how fast it was; the event a control gets says none of that. A swiped page needs all four.
- **Reproduce:** log the event in an `on_input_masked` handler for `.Wheel` while panning, beside `ui.engine.wheel_phase` of the host event.
- **What we do:** `app/main.blood` reads the phase and speed first and keeps them in `kit.Look.pan`, where controls look them up.

## Dragging a control up or down scrolls the page instead

- **Blood:** 0.0.28, `BloodView`
- **What happened:** `on_drag` gets the touch down, then `BloodView` turns a vertical movement into scrolling and the drag ends. Only the app's host can keep the touch, by answering the touch down with `REQ_CAPTURE`; the control itself has no way to ask.
- **Reproduce:** put a box with `on_drag` in a scrolling column and drag it up on Android.
- **What we do:** a handle sets `Look.grab` when it takes the touch, and `app/main.blood` answers `REQ_CAPTURE`.

## A slider's screen reader actions do nothing by themselves

- **Blood:** 0.0.28, `BloodView`
- **What happened:** a box described with `describe_range` and `slider` offers TalkBack a step up, a step down and a set value. They arrive as host events that nothing handles. The actions are offered for a slider that is off, too, unless it is also marked disabled.
- **Reproduce:** describe a box with `describe_range`, turn TalkBack on and swipe up on it.
- **What we do:** `app/main.blood` turns a set value into a touch at that place and a step into a press of a hidden button of the slider's.

## A screen reader is not told when a switch, a choice or a slider changes

- **Blood:** 0.0.28, `BloodAccessibility`
- **What happened:** the control in focus reports a change only when its value text changes. A new checked or selected flag, or a new position in a range, sends no such event, so TalkBack stays silent after a double tap that worked. Android's own switch speaks its new state. Below Android 11 a changed value text is not reported either.
- **Reproduce:** describe a box with `describe_switch`, turn TalkBack on, focus the box and double-tap it.
- **What we do:** `kit` gives each state a value text too, in Android's own words. A selected flag goes out only without them: TalkBack would read both, "selected, selected". Below Android 11 the controls still say their state when they are reached, but not when it changes.

## An animation of no length does not end one under way

- **Blood:** 0.0.28
- **What happened:** giving `spring` a curve of duration 0 leaves a spring that is already moving to the same target running to its end. Only `Scene.prefer(.Instant)` stops it.
- **Reproduce:** start `v.spring` towards 1 with a slow curve, then keep the target and pass duration 0.
- **What we do:** `Look.follow` tells the scene which motion is wanted before every step.

## A row that scrolls sideways hides the rest of itself from a screen reader

- **Blood:** 0.0.28
- **What happened:** `View.scroll` scrolls up and down only, so a sideways row is a clipped box whose content we shift ourselves. Blood leaves whatever lies outside the clip out of the tree TalkBack reads, and we found no way to offer TalkBack a scroll action for such a box. Swiping through the row ends at the last item in sight.
- **Reproduce:** put a shifted row wider than the screen in a box with `clip_children`, turn TalkBack on and swipe right past the last item in sight.
- **What we do:** with a screen reader on, `kit.across` puts a button at each end that moves the row.

## Right-to-left layout does not reach the native text field

- **Blood:** 0.0.28, `BloodEditor`
- **What happened:** in a box with `direction: .RightToLeft`, the text field itself stands in the right place, but what is typed starts by the phone's language and the script typed: Latin letters at the left on an English phone. The field's gravity is `START`, and nothing gives it the box's direction. Read from the code and not seen on a phone: when the `BloodView` itself is turned around, as it is on a phone in Arabic when the manifest has `supportsRtl`, Android places the field from the right edge while `setX` counts from the left, so a field that changes its width lands beside its box until the next frame.
- **Reproduce:** put an `Editor` in a right-to-left box on an English phone and type a word.
- **What we do:** `look.direction` keeps the `BloodView` left to right on every phone, and gives the field inside it the app's direction and a text alignment to its start.

## A drawn line reads by its first letter, not by the box's direction

- **Blood:** 0.0.28, the Android host
- **What happened:** each line of a text is drawn by itself, and Android takes its direction from its first strong letter. In a right-to-left box an English line stands at the right, but its full stop is at its right end, where Android's own texts in a right-to-left view have it at the left. A paragraph can mix both when only some lines start with a Latin word.
- **Reproduce:** draw "Hide the covers." in a box with `direction: .RightToLeft`.
- **What we do:** `kit.list_row` puts a hidden right-to-left mark (U+200F) before a line that fits its width. Longer texts stay as they are drawn.

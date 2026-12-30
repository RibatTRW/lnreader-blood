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
- **What we do:** prove file and folder behavior on a real ARM64 device. `parts/data` makes its folder only when it is not there yet.

## The clock does not say what part of a zone's offset is summer time

- **Blood:** 0.0.28
- **What happened:** `std.sys.Clock.zone_offset` gives one number for a time. LNReader's engine Hermes uses the zone's present standard offset for every year and adds summer time to it, which needs the two apart.
- **Reproduce:** `blood show --docs std.sys.Clock` lists no call for either.
- **What we do:** `parts/words/c/zone.c` asks the C library for both.

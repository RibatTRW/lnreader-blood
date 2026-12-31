# Third-party notices

LNReader Blood starts from [LNReader](https://github.com/lnreader/lnreader), whose MIT notice is in `LICENSE` at the top of this repository.

SQLite 3.51.3, downloaded by `build.sh` and compiled into the app, is in the public domain.

The patches in `experiments/sqlite/patches/` change `bsqlite`, a package of [Blood](https://github.com/anomalyco/blood). Its MIT notice is in `experiments/sqlite/LICENSE-BLOOD.txt`. The last patch follows [grierj/blood-sqlite](https://github.com/grierj/blood-sqlite), whose MIT notice is in `experiments/sqlite/LICENSE-BLOOD-SQLITE.txt`. Nothing of either is in the app.

## Material Color Utilities

`parts/kit/hct.blood` and the colour scheme in `parts/kit/theme.blood` are a translation into Blood of parts of [Material Color Utilities](https://github.com/material-foundation/material-color-utilities) 0.3.0, changed to fit this app.

```text
Copyright 2021 Google LLC

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

The whole licence is in `MATERIAL-COLOR-UTILITIES-LICENSE.txt`. The library comes without a NOTICE file.

## Material Design Icons

`parts/look/shell/assets/look_icons.ttf` is the unchanged font of [Material Design Icons](https://pictogrammers.com/library/mdi/) by the Pictogrammers group, under the Apache License 2.0, whose text is in `MATERIAL-COLOR-UTILITIES-LICENSE.txt`. It is taken from the package `@react-native-vector-icons/material-design-icons` 13.1.2, which carries this licence:

```text
MIT License

Copyright (c) 2015 Joel Arvidsson
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Apache License 2.0

The full licence is in `LICENSE-APACHE-2.0.txt` beside this file.

- OkHttp 4.12.0 and its DNS over HTTPS module 4.9.2, Copyright Square, Inc. `okhttp3/internal/publicsuffix/publicsuffixes.gz` inside it is made from the Mozilla Public Suffix List, under the Mozilla Public License 2.0 (https://publicsuffix.org/list/).
- Okio 3.16.0, Copyright Square, Inc.
- Kotlin standard library 2.2.20, Copyright JetBrains s.r.o. and Kotlin contributors.
- Material Design Icons by Pictogrammers: the close, arrow and menu pictures in `parts/network/shell/res/`.

## Blood

The compiler's runtime, the `ui` and `ui.android` packages compiled into the app, and the copy of its `jni` package in `jni/` carry this licence:

```text
MIT License

Copyright (c) 2026 Anomaly

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The notices of what Blood itself includes are in `THIRD-PARTY-NOTICES.md` of its release archive.

## Day.js

The words and formats of dates in `parts/words/date_words.blood` are taken from [Day.js](https://github.com/iamkun/dayjs), under this licence:

```text
MIT License

Copyright (c) 2018-present, iamkun

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Hermes

The reading of written dates and the time zone rules in `parts/words/moments.blood` are ported from [Hermes](https://github.com/facebook/hermes), under this licence:

```text
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## QuickJS

`build.sh` downloads the single-file source of [quickjs-ng](https://github.com/quickjs-ng/quickjs) at the version in `versions.env` and compiles it into the app, under this licence:

```text
MIT License

Copyright (c) 2016-2026 Fabrice Bellard
Copyright (c) 2017-2025 Charlie Gordon
Copyright (c) 2023 Marcin Kolny
Copyright (c) 2023-2026 Ben Noordhuis
Copyright (c) 2023-2026 Saúl Ibarra Corretgé

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## JavaScript packages for plugins

`parts/plugins/shell/assets/plugins_runtime.txt` holds the packages that LNReader gives its plugins, and those they need. `parts/plugins/runtime/LICENCES.txt` has the name, version and licence of each. The APK holds that file as `assets/notices/plugin-packages-LICENCES.txt`.

#!/usr/bin/env bash
# Builds what compare.py needs, into out/: C SQLite, and Blood's SQLite with our patches.
#   build.sh                      both
#   build.sh broken/<name>.patch  another copy of Blood's SQLite, broken on purpose by that patch
set -euo pipefail
cd "$(dirname "$0")"
. ../../versions.env
# The commit behind Blood's release tag. The package that Blood fetches is the same source without
# the cabi/ and compat/ folders the C library is built from, so the source comes from the repository.
COMMIT=c28f09053cb2fdabfd3bd6ee6aa8222ad3614309
stop() { echo "build.sh: $*" >&2; exit 1; }

blood=${BLOOD:-$(command -v blood || echo "$HOME/.blood/bin/blood")}
# Blood's own source names no version, so there `blood` would run the default one, whatever this folder is pinned to.
export BLOOD_TOOLCHAIN=${BLOOD_TOOLCHAIN:-$BLOOD_VERSION}
[ -x "$blood" ] || stop "Blood $BLOOD_VERSION is not installed; see blood/README.md"
[ "$("$blood" --version | awk '{print $2}')" = "$BLOOD_VERSION" ] || stop "$blood is not Blood $BLOOD_VERSION"
export BLOOD="$blood"
cc=${CC:-cc}
here=$PWD
mkdir -p out

broken=${1:-}
cstamp=$(echo "$SQLITE_ZIP $SQLITE_SHA256 $cc" | cat - build.sh record.c | sha256sum)
if [ -z "$broken" ] && [ "$(cat out/c/stamp 2>/dev/null)" != "$cstamp" ]; then
  rm -rf out/c && mkdir -p out/c/src
  curl -fsSL --retry 3 -o out/c/sqlite.zip "https://sqlite.org/$SQLITE_ZIP"
  echo "$SQLITE_SHA256  out/c/sqlite.zip" | sha256sum -c --quiet || stop "the SQLite download is not the pinned one"
  unzip -qjo out/c/sqlite.zip '*/sqlite3.c' '*/sqlite3.h' -d out/c/src
  # The flags of parts/data/package.blood.
  flags="-O2 -w -fPIC -DSQLITE_ENABLE_FTS5 -DSQLITE_THREADSAFE=1"
  $cc $flags -shared -o out/c/libsqlite3.so.0 -Wl,-soname,libsqlite3.so.0 out/c/src/sqlite3.c -lm -ldl -lpthread &
  first=$!
  mkdir -p out/c/recording
  renamed=
  for f in open close exec prepare_v2 step reset finalize clear_bindings bind_int64 bind_double bind_text64; do
    renamed+=" -Dsqlite3_$f=real_$f"
  done
  $cc $flags $renamed -c -o out/c/recording/sqlite3.o out/c/src/sqlite3.c
  $cc -O2 -fPIC -Iout/c/src -DLOG="\"$here/out/port.log\"" -c -o out/c/recording/record.o record.c
  $cc -shared -o out/c/recording/libsqlite3.so.0 -Wl,-soname,libsqlite3.so.0 out/c/recording/*.o -lm -ldl -lpthread
  ln -sf libsqlite3.so.0 out/c/recording/libsqlite3.so
  wait "$first"
  ln -s libsqlite3.so.0 out/c/libsqlite3.so
  echo "$cstamp" > out/c/stamp
fi

name=blood
[ -z "$broken" ] || name=$(basename "$broken" .patch)
stamp=$(cat build.sh patches/*.patch ${broken:+"$broken"} | sha256sum)
[ "$(cat "out/$name/stamp" 2>/dev/null)" != "$stamp" ] || exit 0

rm -rf "out/$name" out/src && mkdir -p "out/$name" out/src
if ! git -C out/source.git cat-file -e "$COMMIT" 2>/dev/null; then
  rm -rf out/source.git
  git init -q --bare out/source.git
  git -C out/source.git fetch -q --depth 1 https://github.com/anomalyco/blood "$COMMIT" || { rm -rf out/source.git; stop "cannot fetch Blood's source"; }
fi
git -C out/source.git --work-tree="$here/out/src" checkout -qf "$COMMIT" -- .
for patch in patches/*.patch ${broken:+"$broken"}; do
  patch -d out/src -p1 -s --no-backup-if-mismatch < "$patch"
done
# Blood ties a compiler cache to the folder of the source, so every copy is built in the same one
# and a second copy compiles only what its patch changes. Another version cannot open the cache at all.
(
  cd out/src
  "$BLOOD" --db "../cache-header-$BLOOD_VERSION" build bsqlite.cabi --cdylib --dev -o "$here/out/$name/header.so" --emit-header "$here/out/$name/blood_sqlite.h"
  sh pkg/bsqlite/compat/build.sh --db "$here/out/cache-$BLOOD_VERSION" --header "$here/out/$name/blood_sqlite.h" --prefix "$here/out/$name/prefix"
)
rm -rf "out/$name/header.so" out/src
echo "$stamp" > "out/$name/stamp"

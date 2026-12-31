#!/bin/bash
# Records the novel page's rows from LNReader's own code into parts/novel.jsonl: its screens under Jest, and its
# native row text with the Kotlin compiler that Gradle keeps, so neither a build nor a device is needed.
# usage: record_novel_rows.sh <folder of a Gradle's jars> <android.jar>
set -euo pipefail
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
trap 'rm -r "$work"' EXIT
export LNB_NOVEL_ROWS=$work/screens.jsonl LNB_ROW_WORDS=$work/words
npx jest -c blood/measure/jest.novel.config.js
std=$(ls "$1"/kotlin-stdlib-[0-9]*.jar)
printf 'package androidx.annotation\nannotation class Keep\n' > "$work/Keep.kt"
printf 'package com.facebook.proguard.annotations\nannotation class DoNotStrip\n' > "$work/DoNotStrip.kt"
list=modules/nitro-chapter-list
java -cp "$1/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -nowarn -no-stdlib -no-reflect -cp "$std:$2" -d "$work/out" \
    "$work"/*.kt blood/measure/RecordChapterRows.kt \
    $list/nitrogen/generated/android/kotlin/com/margelo/nitro/nitrochapterlist/ChapterRow.kt \
    $list/android/src/main/java/com/margelo/nitro/nitrochapterlist/chapter/ChapterRowFormatter.kt
java -cp "$work/out:$std" RecordChapterRowsKt > "$work/rows.jsonl"
cat "$LNB_NOVEL_ROWS" "$work/rows.jsonl" | sort > blood/measure/parts/novel.jsonl

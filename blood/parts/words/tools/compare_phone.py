#!/usr/bin/env python3
"""Compares the short dates of the installed Blood app with those of LNReader's own date class.

usage: compare_phone.py <adb serial> <LNReader APK> [Blood app package]

Needs an emulator or phone with adb, ANDROID_HOME and a JDK. The class runs out of the APK in a process of
its own, so LNReader need not be installed. Both ask the same Android for the same days in all 35 languages
and in some a phone may report.
"""

import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
RECEIVER = "io.github.ribattrw.lnreaderblood.CheckReceiver"
OTHERS = "de-AT en-GB en-US en-SG es-419 pt-PT zh-Hans-CN zh-Hant-TW nb-NO th-TH ar-EG fa-IR he-IL iw-IL sr-Latn-RS fil en-US-u-mu-celsius ar-EG-u-nu-latn x".split()


def main():
    serial, apk = sys.argv[1:3]
    package = sys.argv[3] if len(sys.argv) > 3 else "io.github.ribattrw.lnreaderblood.preview"
    sdk = Path(os.environ["ANDROID_HOME"])

    def adb(*args):
        done = subprocess.run([sdk / "platform-tools/adb", "-s", serial, *args], check=True, capture_output=True, text=True)
        return done.stdout

    checks = (ROOT / "blood/app/checks.blood").read_text()
    times = re.search(r"const SHORT_DATES: .* = \[(.*)\]", checks).group(1).replace("_", "").replace(" ", "")
    source = (ROOT / "src/i18n/translations.ts").read_text()
    files = re.findall(r"^import (\w+) from '\./languages/", source, re.M)
    names = {"ptBr": "pt-BR", "zhCn": "zh-CN", "zhTw": "zh-TW"}
    tags = [names.get(f, f) for f in files] + OTHERS

    with tempfile.TemporaryDirectory() as work:
        versions = dict(re.findall(r"^(\w+)=(\S+)", (ROOT / "blood/versions.env").read_text(), re.M))
        tools = sdk / "build-tools" / versions["BUILD_TOOLS_VERSION"]
        stub = Path(work, "DateTimeFormat.java")
        stub.write_text(
            "package com.facebook.hermes.intl; public class DateTimeFormat {"
            " public DateTimeFormat(java.util.List<String> l, java.util.Map<String, Object> o) {}"
            " public String format(double n) { return null; } }"
        )
        subprocess.run(["javac", "-source", "17", "-target", "17", "-nowarn", "-d", work, stub, HERE / "HermesDates.java"], check=True, capture_output=True)
        subprocess.run([tools / "d8", "--min-api", "28", "--output", f"{work}/dates.zip", f"{work}/HermesDates.class"], check=True, capture_output=True)
        adb("push", f"{work}/dates.zip", "/data/local/tmp/words-dates.zip")
        adb("push", apk, "/data/local/tmp/words-lnreader.apk")
    try:
        told = adb("shell", f"CLASSPATH=/data/local/tmp/words-dates.zip:/data/local/tmp/words-lnreader.apk app_process / HermesDates {times} {','.join(tags)}")
    finally:
        adb("shell", "rm -f /data/local/tmp/words-dates.zip /data/local/tmp/words-lnreader.apk")
    theirs = dict(line.split("\t") for line in told.splitlines())

    differ = 0
    for tag in tags:
        adb("logcat", "-c")
        adb("shell", f"am broadcast -n {package}/{RECEIVER} --es name short_dates --es arg {tag}")
        for _ in range(100):
            log = re.search(r"process \d+ (\{\"id\":\"short_dates\".*\})", adb("logcat", "-d", "-v", "raw", "-s", "LNReaderBlood"))
            if log:
                break
            time.sleep(0.1)
        else:
            sys.exit(f"the Blood app did not answer for {tag}")
        ours = json.loads(log.group(1))["detail"]
        same = ours == theirs[tag]
        differ += not same
        print(f"{'same  ' if same else 'DIFFER'} {tag}\t{ours}" + ("" if same else f"\n       LNReader\t{theirs[tag]}"))
    print(f"{len(tags)} languages, {times.count(',') + 1} days each, {differ} differ")
    return 1 if differ else 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""Turns LNReader's language files into the Blood tables in ../strings.blood.

usage: import_strings.py [src/i18n folder [output file]]

build.sh runs this, so a Crowdin update needs no other step. src/i18n/translations.ts says which
file serves which language, and the English file says which keys exist, as in LNReader.
"""
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
# The forms i18n-js can ask for: it picks by English rules in every language.
FORMS = ("zero", "one", "other")
CLDR_FORMS = {"zero", "one", "two", "few", "many", "other"}


def languages(i18n):
    """Tag and file of each language, in the order translations.ts registers them."""
    source = (i18n / "translations.ts").read_text(encoding="utf-8")
    files = dict(re.findall(r"^import (\w+) from '\./(languages/[^']+)';$", source, re.M))
    table = re.search(r"new I18n\(\{(.*?)\}\)", source, re.S)
    if not table:
        sys.exit("translations.ts no longer registers its languages in new I18n({...})")
    found = []
    for entry in filter(None, (e.strip() for e in table[1].split(","))):
        tag, _, name = (part.strip(" '") for part in entry.partition(":"))
        if (name or tag) not in files:
            sys.exit(f"translations.ts registers {entry!r} without importing its file")
        found.append((tag, files.pop(name or tag)))
    if files:
        sys.exit(f"translations.ts imports files it does not register: {', '.join(files.values())}")
    return found


def is_plural(node):
    return isinstance(node, dict) and "other" in node and set(node) <= CLDR_FORMS


def shape(node, path=()):
    """Every text and every plural group below node, by its dotted key."""
    for name, value in node.items():
        at = (*path, name)
        if isinstance(value, dict) and not is_plural(value):
            yield from shape(value, at)
        else:
            yield ".".join(at), is_plural(value)


def find(node, key):
    for name in key.split("."):
        if not isinstance(node, dict) or name not in node:
            return None
        node = node[name]
    return node


def quoted(text):
    if text is None:
        return ".None"
    out = json.dumps(text, ensure_ascii=False).replace("$", "$$")
    # Blood shares JSON's \\ \" \n \r \t only. Whole escapes are matched, so a written backslash stays one.
    names = {"b": "0008", "f": "000c"}
    out = re.sub(r"\\(?:u([0-9a-f]{4})|(.))", lambda m: "\\u{%s}" % (m[1] or names[m[2]]) if m[1] or m[2] in names else m[0], out)
    return f".Some({out})"


def variant(key):
    """common.custom_code -> Common_CustomCode; LNReader's dots stay visible as underscores."""
    return "_".join("".join(w[:1].upper() + w[1:] for w in part.split("_")) for part in key.split("."))


def enum(name, doc, keys):
    names = {}
    for key in keys:
        if names.setdefault(variant(key), key) != key:
            sys.exit(f"{key} and {names[variant(key)]} would share the name {variant(key)}")
    yield f"/// {doc}"
    yield f"@derive(Copy, Eq, std.arena.Ordinal)\npub enum {name} {{"
    yield from (f"    {n}" for n in names)
    yield "}\n"
    yield f"const {name.upper()}_NAMES: [str; {len(keys)}] = ["
    yield from (f'    "{key}",' for key in keys)
    yield "]\n"


def tables(i18n):
    tags = languages(i18n)
    files = {tag: json.loads((i18n / file).read_text(encoding="utf-8")) for tag, file in tags}
    keys = sorted(shape(files["en"]))
    texts = [key for key, plural in keys if not plural]
    counted = [key for key, plural in keys if plural]

    yield "// Generated from src/i18n by tools/import_strings.py. Do not edit: build.sh writes it again.\nnamespace words\n"
    yield from enum("Text", "A text of LNReader's `strings.json`: `libraryScreen.empty` is `.LibraryScreen_Empty`.", texts)
    yield from enum("Counted", "A text that depends on a number: `time.days` is `.Time_Days`.", counted)
    yield f"const TAGS: [str; {len(tags)}] = [{', '.join(json.dumps(tag) for tag, _ in tags)}]\n"

    yield f"/// By language, then `Text`. `.None` where the file has no text."
    yield f"const TEXTS: [[Option<str>; {len(texts)}]; {len(tags)}] = ["
    for tag, file in tags:
        yield f"    [ // {tag}"
        for key in texts:
            value = find(files[tag], key)
            if value is not None and not isinstance(value, str):
                sys.exit(f"{file}: {key} is a text in English but not here")
            yield f"        {quoted(value)},"
        yield "    ],"
    yield "]\n"

    yield f"/// By language, then `Counted`, then the forms {', '.join(FORMS)}."
    yield f"const FORMS: [[[Option<str>; {len(FORMS)}]; {len(counted)}]; {len(tags)}] = ["
    for tag, file in tags:
        yield f"    [ // {tag}"
        for key in counted:
            value = find(files[tag], key)
            if value is not None and not (isinstance(value, dict) and value and set(value) <= CLDR_FORMS):
                sys.exit(f"{file}: {key} has plural forms in English but not here")
            forms = [(value or {}).get(form) for form in FORMS]
            if value and not any(form is not None for form in forms):
                sys.exit(f"{file}: {key} has only forms LNReader never asks for: {', '.join(value)}")
            yield f"        [{', '.join(map(quoted, forms))}],"
        yield "    ],"
    yield "]"


def main():
    i18n = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parents[3] / "src/i18n"
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else HERE.parent / "strings.blood"
    text = "\n".join(tables(i18n)) + "\n"
    if not out.exists() or out.read_text(encoding="utf-8") != text:
        out.write_text(text, encoding="utf-8")


if __name__ == "__main__":
    main()

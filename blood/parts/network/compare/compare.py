"""Compares two runs of serve.py in full: every request's bytes, every answer and the plugin's saved files.

usage: compare.py LNREADER_OUT THIS_APP_OUT    (exit 1 when anything differs, 2 when a run is not whole)
Only what must differ is evened out: the app's package name, the form boundary, and Chromium's own
second try of a request whose connection was closed under it.
"""
import base64, collections, json, pathlib, re, sys

ours, theirs = "io.github.ribattrw.lnreaderblood", "com.rajarsheechatterjee.LNReader"
FILES = ("custom.js", "custom.css")


def even(s):
    s = re.sub(rf"({re.escape(ours)}|{re.escape(theirs)})(\.\w+)?", "PACKAGE", s)
    return re.sub(r"(ExpoFetchFormBoundary)\w{16}", r"\1", s)


def shown(headers):
    """As JavaScript's Headers shows them: lowercase, and one line for each name."""
    out = {}
    for h in headers:
        out.setdefault(h["name"].lower(), []).append(h["value"])
    return {name: ", ".join(values) for name, values in out.items()}


def told(a):
    # LNReader never tells that a body stopped early; this app does, beside the same bytes.
    a = {k: v for k, v in a.items() if k != "broken" and v is not None}
    if "headers" in a:
        a["headers"] = shown(a["headers"])
    a = json.loads(even(json.dumps(a)))
    if "body" in a:
        a["body"] = even(base64.b64decode(a["body"]).decode("latin1"))
    return a


def answers(folder):
    """Every answer the lists owe, each exactly once."""
    out, seen, wrong = {}, collections.Counter(), []
    expected = json.loads((folder / "expected.json").read_text())
    for name in expected:
        log = folder / f"{name}.jsonl"
        for line in log.read_text().splitlines() if log.exists() else []:
            group = json.loads(line)
            seen[name, group["group"]] += 1
            for i, a in enumerate(group["answers"]):
                out[f"{name} {group['group']}.{i}"] = told(a)
    owed = {(name, g): size for name, sizes in expected.items() for g, size in enumerate(sizes)}
    wrong += [f"{name} {g}: answered {seen[name, g]} times" for name, g in sorted(owed.keys() | seen.keys())
              if seen[name, g] != 1 or (name, g) not in owed]
    wrong += [f"{name} {g}.{i}: no answer" for (name, g), size in owed.items() for i in range(size)
              if seen[name, g] and f"{name} {g}.{i}" not in out]
    if wrong:
        print(f"{folder} is not a whole run:", *wrong, sep="\n  ")
        sys.exit(2)
    return out


def wire(folder):
    out = {}
    for line in open(folder / "wire.jsonl"):
        r = json.loads(line)
        first = r["head"].split(" ")[1]
        # A page asks for its icon when it likes, and other programs knock on every open port.
        if "favicon" in first or "host: 127.0.0.1" in r["head"].lower():
            continue
        n = re.search(r"[?&]n=([\w-]+)", first)
        sent = out.setdefault(n.group(1) if n else first, [])
        request = even(r["head"]) + even(bytes.fromhex(r["body"]).decode("latin1"))
        if not (first.startswith("/drop") and request in sent):
            sent.append(request)
    return out


def files(folder):
    missing = [name for name in FILES if not (folder / "files" / name).is_file()]
    if missing:
        print(f"{folder}/files lacks", *missing)
        sys.exit(2)
    return {name: (folder / "files" / name).read_bytes().decode("latin1") for name in FILES}


if __name__ == "__main__":
    a, b = (pathlib.Path(p) for p in sys.argv[1:3])
    bad = 0
    for what, read in (("answer", answers), ("request", wire), ("file", files)):
        x, y = read(a), read(b)
        for key in sorted(x.keys() | y.keys()):
            if x.get(key) != y.get(key):
                bad += 1
                print(f"--- {what} {key}", *(f"{who}: {json.dumps(v.get(key), ensure_ascii=False, indent=1)}"
                                             for who, v in (("LNReader", x), ("this app", y))), sep="\n")
        print(f"{what}s: {len(x.keys() | y.keys())} compared")
    print("same" if not bad else f"{bad} differ")
    sys.exit(bool(bad))

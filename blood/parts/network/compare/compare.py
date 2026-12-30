"""Compares two runs of serve.py in full: every request's bytes and every answer.

usage: compare.py LNREADER_OUT THIS_APP_OUT    (exit 1 when anything differs)
Only what must differ is evened out: the app's package name, the form boundary, the clock and numbers a run makes up.
"""
import base64, json, pathlib, re, sys

ours, theirs = "io.github.ribattrw.lnreaderblood", "com.rajarsheechatterjee.LNReader"


def even(s):
    s = re.sub(rf"({re.escape(ours)}|{re.escape(theirs)})(\.\w+)?", "PACKAGE", s)
    return re.sub(r"(ExpoFetchFormBoundary)\w{16}", r"\1", s)


def shown(headers):
    """As JavaScript's Headers shows them: lowercase, and one line for each name."""
    out = {}
    for h in headers:
        out.setdefault(h["name"].lower(), []).append(h["value"])
    return {name: ", ".join(values) for name, values in out.items()}


def body_of(a):
    """The random form boundary also stands in bodies that say what they were sent."""
    if a and "body" in a:
        a["body"] = even(base64.b64decode(a["body"]).decode("latin1"))
    return a


def answers(folder):
    out = {}
    for line in open(folder / "answers.jsonl"):
        told = json.loads(line)
        for i, a in enumerate(told["answers"]):
            # LNReader never tells that a body stopped early; this app does, beside the same bytes.
            told_here = {k: v for k, v in a.items() if k != "broken" and v is not None}
            if "headers" in told_here:
                told_here["headers"] = shown(told_here["headers"])
            out[told["group"], i] = told_here
    return out


def wire(folder):
    out = {}
    for line in open(folder / "wire.jsonl"):
        r = json.loads(line)
        first = r["head"].split(" ")[1]
        # A page asks for its icon when it likes, and other programs knock on every open port.
        if "favicon" in first or "Host: 127.0.0.1" in r["head"] or "host: 127.0.0.1" in r["head"]:
            continue
        body = even(bytes.fromhex(r["body"]).decode("latin1"))
        n = re.search(r"[?&]n=([\w-]+)", first)
        out.setdefault(n.group(1) if n else first, []).append(even(r["head"]) + body)
    return out


a, b = (pathlib.Path(p) for p in sys.argv[1:3])
bad = 0
for what, x, y in (("answer", answers(a), answers(b)), ("request", wire(a), wire(b))):
    for key in sorted(set(x) | set(y), key=str):
        one, two = x.get(key), y.get(key)
        if what == "answer":
            one, two = (body_of(json.loads(even(json.dumps(v)))) if v else v for v in (one, two))
        if one != two:
            bad += 1
            print(f"--- {what} {key}\n  LNReader: {json.dumps(one, ensure_ascii=False)[:1500]}\n  this app: {json.dumps(two, ensure_ascii=False)[:1500]}")
    print(f"{what}s: {len(set(x) | set(y))} compared")
print("same" if not bad else f"{bad} differ")
sys.exit(bool(bad))

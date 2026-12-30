"""Adds each part's shell/manifest.xml to the app's manifest, so parts never edit one shared file.

usage: merge_manifest.py BASE OUT FRAGMENT...
A fragment is a <manifest> whose <application> children and other elements are copied across.
Two parts may ask for the same permission, but only with the same limits.
"""
import sys
import xml.etree.ElementTree as ET

ANDROID = "http://schemas.android.com/apk/res/android"
NAME = f"{{{ANDROID}}}name"
ET.register_namespace("android", ANDROID)


def merge(base_path, fragment_paths):
    tree = ET.parse(base_path)
    root = tree.getroot()
    app = root.find("application")
    seen = {(e.tag, e.get(NAME)): (base_path, e.attrib) for e in [*root, *app] if e.get(NAME)}
    for path in fragment_paths:
        fragment = ET.parse(path).getroot()
        inner = fragment.find("application")
        for parent, children in ((root, fragment), (app, [] if inner is None else inner)):
            for child in children:
                if child.tag == "application":
                    continue
                key = (child.tag, child.get(NAME))
                if key in seen and child.get(NAME):
                    first, attributes = seen[key]
                    if child.tag != "uses-permission":
                        sys.exit(f"{path}: {child.tag} {key[1]} is already declared in {first}")
                    if child.attrib != attributes:
                        sys.exit(f"{path}: {key[1]} is declared with other limits in {first}")
                    continue
                seen[key] = (path, child.attrib)
                # Permissions must come before <application> for aapt2's strict order check.
                if parent is root:
                    root.insert(list(root).index(app), child)
                else:
                    parent.append(child)
    return tree


if __name__ == "__main__":
    base, out, *fragments = sys.argv[1:]
    merge(base, fragments).write(out, encoding="utf-8", xml_declaration=True)

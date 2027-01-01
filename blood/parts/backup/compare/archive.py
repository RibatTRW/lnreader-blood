"""Packs and unpacks zip files for record_backups.test.ts, with Python's own zip code.

    archive.py pack FOLDER FILE.zip      archive.py unpack FILE.zip FOLDER
"""
import os
import sys
import zipfile

act, source, target = sys.argv[1:]
if act == "unpack":
    with zipfile.ZipFile(source) as z:
        z.extractall(target)
else:
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
        for folder, names, files in os.walk(source):
            names.sort()
            for name in sorted(files):
                path = os.path.join(folder, name)
                # One date for all, so that the same input gives the same bytes.
                entry = zipfile.ZipInfo(os.path.relpath(path, source), (2026, 6, 15, 10, 0, 0))
                entry.compress_type = zipfile.ZIP_DEFLATED
                with open(path, "rb") as f:
                    z.writestr(entry, f.read())

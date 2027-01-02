"""Refuses Java that calls Android newer than the oldest version the app installs on.

usage: api_floor.py API_VERSIONS_XML CLASSES_DIR
javac compiles against the newest Android, so such a call builds and then crashes on an old phone.
Blood's own host classes (org.bloodlang) are Blood's to keep; only this repository's are read.
"""
import pathlib
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

FLOOR = 28
OURS = "io/github/ribattrw/lnreaderblood"
# Uses that a Build.VERSION.SDK_INT test in the code keeps away from older phones.
GUARDED = {
    ("Unlock", "android/hardware/biometrics/BiometricManager"),
    ("Unlock", "android/hardware/biometrics/BiometricManager$Authenticators"),
    ("Unlock", "android/hardware/biometrics/BiometricPrompt$Builder.setAllowedAuthenticators"),
    ("Crash", "android/app/ActivityManager.getHistoricalProcessExitReasons"),
    ("Crash", "android/app/ApplicationExitInfo"),
    ("Crash", "android/app/ApplicationExitInfo.getDescription"),
    ("Crash", "android/app/ApplicationExitInfo.getProcessName"),
    ("Crash", "android/app/ApplicationExitInfo.getReason"),
    ("Crash", "android/app/ApplicationExitInfo.getTimestamp"),
    ("Painter", "android/widget/RemoteViews.<init>"),
    ("Painter", "android/widget/RemoteViews.setViewOutlinePreferredRadiusDimen"),
    ("MainActivity", "android/content/res/Configuration.fontWeightAdjustment"),
    ("MainActivity", "android/view/Window.setDecorFitsSystemWindows"),
    ("MainActivity", "android/view/Window.setNavigationBarContrastEnforced"),
    ("Shell", "android/app/Activity.getSplashScreen"),
    ("Shell", "android/window/SplashScreen"),
    ("Shell", "android/window/SplashScreen$OnExitAnimationListener"),
    ("Shell", "android/window/SplashScreen.setOnExitAnimationListener"),
    ("Shell", "android/window/SplashScreenView"),
    ("Shell", "android/window/SplashScreenView.remove"),
    ("Calls", "android/view/View.getWindowInsetsController"),
    ("Calls", "android/view/WindowInsetsController"),
    ("Calls", "android/view/WindowInsetsController.hide"),
    ("Calls", "android/view/WindowInsetsController.setSystemBarsAppearance"),
    ("Calls", "android/view/WindowInsetsController.setSystemBarsBehavior"),
    ("Calls", "android/view/WindowInsetsController.show"),
    ("Calls", "android/view/WindowInsets$Type"),
    ("Calls", "android/view/WindowInsets$Type.systemBars"),
}
MEMBER = re.compile(r"= (Methodref|InterfaceMethodref|Fieldref)\s+\S+\s+// (\S+?)\.\"?([^\s\":]+)\"?:(\S+)")
CLASS = re.compile(r"= Class\s+\S+\s+// \"?\[*L?([\w/$]+)")
PARENTS = re.compile(r"^\s+super_class: #\d+\s+// (\S+)", re.M)


def since(api, name, member):
    """The Android version that brought `member`, looked up through parents, or None if unknown."""
    entry = api.get(name)
    if entry is None:
        return None
    born = int(entry.get("since", "1").split(".")[0])
    if member is None:
        return born
    for e in entry:
        if e.tag in ("method", "field") and e.get("name") == member:
            return max(born, int(e.get("since", "1").split(".")[0]))
    found = [since(api, e.get("name"), member) for e in entry if e.tag in ("extends", "implements")]
    return min((f for f in found if f is not None), default=None)


def main(xml, classes):
    api = {c.get("name"): c for c in ET.parse(xml).getroot().iter("class")}
    files = sorted((pathlib.Path(classes) / OURS).rglob("*.class"))
    if not files:
        sys.exit(f"api_floor.py: no classes in {classes}/{OURS}")
    parents, uses = {}, []
    for file in files:
        own = str(file.relative_to(classes))[: -len(".class")]
        text = subprocess.run(["javap", "-v", "-p", file], check=True, capture_output=True, text=True).stdout
        parents[own] = PARENTS.search(text)[1]
        uses += [(own, name, None, name) for name in CLASS.findall(text)]
        for kind, name, member, kind_type in MEMBER.findall(text):
            signature = member if kind == "Fieldref" else member + kind_type
            uses.append((own, name, signature, f"{name}.{member}"))
    wrong = set()
    for own, name, member, shown in uses:
        while name in parents:
            name = parents[name]
        born = since(api, name, member)
        if born and born > FLOOR and (own.rsplit("/", 1)[-1], shown) not in GUARDED:
            wrong.add(f"{own}: {shown} needs Android API {born}, but the app installs from API {FLOOR}")
    sys.exit("\n".join(sorted(wrong)) or 0)


main(*sys.argv[1:])

"""Install Fusion Power Tools into the Herdr app on macOS or Linux, from this checkout.

    python3 docs/install-fusion.py              install or update, then switch to the layout
    python3 docs/install-fusion.py --no-switch

1. Checks what the tools need: git, Node (Agent Usage; Deck Chat wants 22+), ripgrep (Project
   Search, Go to File) and `herdr-app`. `gh` and `claude` are optional.
2. Copies every packaged mod and both layouts into the Herdr home (docs/sync-mods.py), except
   Spotify Mini: Fusion Power Tools has no place for it.
3. Merges keys.json into the home's keys.json, leaving out the shortcuts of the mods it skips: a
   key the person already binds keeps its action, and is listed. The old file is kept as
   keys.json.bak-powertools.
4. Turns on the repository's git hooks in this clone (core.hooksPath), so a `git pull` copies
   the new mods into the home without running this again.
5. Runs `herdr-app check` on each mod, then switches the window to Fusion Power Tools. Cmd+Shift+L
   switches layouts; the person's own layout is never changed.

Run it again at any time: it only adds what is missing.
"""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
LAYOUT = "fusion-powertools"
# Mods Fusion Power Tools leaves out. A Spotify Mini installed before stays, for the Power Tools layout.
SKIP = ["spotify-mini"]


def default_home():
    return Path(os.environ.get("HERDR_APP_HOME") or "~/.config/herdr-app").expanduser()


def node_major():
    try:
        out = subprocess.check_output(["node", "--version"], text=True).strip()
        return int(out.lstrip("v").split(".")[0])
    except (OSError, subprocess.CalledProcessError, ValueError):
        return None


def requirements():
    """(missing and needed, missing and optional), each a list of lines."""
    needed, optional = [], []
    if not shutil.which("git"):
        needed.append("git: the Git panel, Git Diff and the file tools")
    major = node_major()
    if major is None or major < 18:
        needed.append("Node.js 18+ (brew install node): Agent Usage")
    elif major < 22:
        optional.append(f"Node.js 22+ (you have {major}): Deck Chat starts Claude in its terminal UI without it")
    if not shutil.which("rg"):
        needed.append("ripgrep (brew install ripgrep): Project Search and Go to File")
    if not shutil.which("herdr-app"):
        needed.append("herdr-app on the PATH: install the Herdr app and start it once")
    if not shutil.which("gh"):
        optional.append("GitHub CLI (brew install gh): the Git panel's GitHub marks and failed CI steps")
    if not shutil.which("claude"):
        optional.append("Claude Code (claude): Deck Chat, the commit-message writer and agents started from Linear")
    return needed, optional


def skipped(action):
    """Whether a shortcut's action belongs to a mod this installer leaves out: "mod.open:spotify-mini",
    "spotify-mini.toggle"."""
    return any(action == f"mod.open:{mod}" or action.startswith(f"{mod}.") for mod in SKIP)


def merge_keys(home):
    """keys.json into the home's keys.json, keeping every key the person binds. Answers what was
    added, what was kept, and whether the person's old file was backed up just now."""
    ours = json.loads((ROOT / "keys.json").read_text(encoding="utf-8"))
    path = home / "keys.json"
    text = path.read_text(encoding="utf-8") if path.is_file() else "{}"
    theirs = json.loads(text or "{}")
    added, kept, backed_up = [], [], False
    for section, bindings in ours.items():
        have = theirs.setdefault(section, {})
        for key, action in bindings.items():
            if skipped(action):
                continue
            if key not in have:
                have[key] = action
                added.append(f"{section}: {key} -> {action}")
            elif have[key] != action:
                kept.append(f"{section}: {key} stays {have[key]!r} (Power Tools: {action})")
    if added:
        backup = home / "keys.json.bak-powertools"
        if path.is_file() and not backup.exists():
            shutil.copy2(path, backup)
            backed_up = True
        tmp = path.with_name(".keys.json.powertools")
        tmp.write_text(json.dumps(theirs, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        os.replace(tmp, path)
    return added, kept, backed_up


def hooks():
    """Turns on .githooks in this clone, unless it already uses other hooks. Says what it did."""
    def git(*args):
        return subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, text=True)
    current = git("config", "core.hooksPath").stdout.strip()
    if current == ".githooks":
        return "git hooks: already on"
    if current:
        return f"git hooks: left as they are (core.hooksPath is {current!r}); run this again after a pull"
    if git("config", "core.hooksPath", ".githooks").returncode:
        return "git hooks: could not turn them on; run this again after a pull"
    return "git hooks: turned on, so a git pull keeps Herdr's copies up to date"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--home", type=Path, default=default_home(), help="the Herdr home (default: $HERDR_APP_HOME, else ~/.config/herdr-app)")
    parser.add_argument("--no-switch", action="store_true", help="install without switching the window to the layout")
    args = parser.parse_args()
    if os.name == "nt":
        parser.exit(2, "On Windows, run docs\\install-windows.py instead.\n")
    home = args.home.expanduser().resolve()
    if not (home / "layouts").is_dir():
        parser.exit(1, f"No Herdr home at {home}: start the Herdr app once, or pass --home\n")

    needed, optional = requirements()
    for line in optional:
        print(f"optional, not found: {line}")
    if needed:
        for line in needed:
            print(f"needed, not found: {line}", file=sys.stderr)
        parser.exit(1, "Install what is missing, then run this again.\n")

    sync = [sys.executable, str(ROOT / "docs" / "sync-mods.py"), "--home", str(home)]
    for mod in SKIP:
        sync += ["--skip", mod]
    subprocess.run(sync, check=True)

    added, kept, backed_up = merge_keys(home)
    print(f"keys.json: {len(added)} shortcut(s) added" + (", your old file kept as keys.json.bak-powertools" if backed_up else ""))
    for line in kept:
        print(f"  {line}")

    print(hooks())

    failed = []
    for manifest in sorted(ROOT.glob("packages/*/mods/*/mod.json")):
        name = manifest.parent.name
        if name in SKIP:
            continue
        r = subprocess.run(["herdr-app", "check", str(home / "mods" / name)], capture_output=True, text=True)
        if r.returncode:
            failed.append(name)
            print(f"check failed: {name}\n{r.stdout}{r.stderr}", file=sys.stderr)
    if failed:
        parser.exit(1, f"{len(failed)} mod(s) failed herdr-app check: {', '.join(failed)}\n")
    print("Every mod passed herdr-app check.")

    if not args.no_switch:
        subprocess.run(["herdr-app", "do", "layout.switch", "--name", LAYOUT], check=False)
        print("Switched to Fusion Power Tools. Cmd+Shift+L switches layouts; your own layout is unchanged.")
    print("Next: open the Linear panel (Ctrl+Cmd+I) and connect your own Linear personal API key.")


if __name__ == "__main__":
    main()

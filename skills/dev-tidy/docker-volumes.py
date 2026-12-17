#!/usr/bin/env python3
"""Remove Docker volumes no container references and nothing can attach again."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
LIBRARY = Path.home().resolve() / "Library"


def docker(*args):
    return subprocess.run(["docker", *args], capture_output=True, text=True, check=True).stdout


# wp-env names a stack <folder>-<first 8 of md5 of its config path>, so an existing folder
# that hashes to a volume's project can still start that stack.
def owned(hashes, places):
    private = [".git", "node_modules", ".Trash", ".Trashes", ".Spotlight-V100", ".DocumentRevisions-V100", ".TemporaryItems", ".fseventsd"]
    skipped = [part for name in private for part in ("-name", name, "-o")]
    result = subprocess.run(
        ["find", *map(str, places), "(", *skipped, "-path", str(LIBRARY), ")", "-prune",
         "-o", "(", "-type", "d", "-o", "-name", ".wp-env*.json", ")", "-print0"], capture_output=True)
    # macOS privacy controls answer "Operation not permitted" for folders the user does own.
    unread = [line for line in result.stderr.decode(errors="replace").splitlines()
              if not line.endswith(("Permission denied", "No such file or directory"))]
    if unread:
        raise OSError(unread[0])
    found = set()
    for path in filter(None, result.stdout.split(b"\0")):
        config = path if path.endswith(b".json") else path + b"/.wp-env.json"
        # macOS reaches /tmp and /var through /private, and wp-env hashes the spelling it was given.
        for spelling in {config, config[len(b"/private"):] if config.startswith(b"/private/") else config}:
            found.add(hashlib.md5(spelling).hexdigest()[:8])
    return hashes & found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--yes", action="store_true")
    parser.add_argument("--kept", action="store_true")
    parser.add_argument("--home", action="append", default=[], type=Path)
    parser.add_argument("--root", action="append", default=[], type=Path)
    args = parser.parse_args()
    names = docker("volume", "ls", "-q", "-f", "dangling=true").split()
    if not names:
        return 0
    anonymous, stacks, failed = [], {}, 0
    for volume in json.loads(docker("volume", "inspect", *names)):
        labels = volume.get("Labels") or {}
        project = labels.get("com.docker.compose.project", "")
        match = re.fullmatch(r"wp-env-.+-([0-9a-f]{8})", project)
        if match:
            stacks.setdefault((project, match[1]), []).append(volume["Name"])
        elif re.fullmatch(r"[0-9a-f]{64}", volume["Name"]) and set(labels) == {"com.docker.volume.anonymous"}:
            anonymous.append(volume["Name"])

    runtimes = {entry.name.lower() for home in args.home if home.is_dir() for entry in home.iterdir()}
    stacks = {key: value for key, value in stacks.items() if key[0] not in runtimes}
    if stacks:
        try:
            linked = [path for path in Path.home().iterdir() if path.is_symlink()]
            mounts = [path for path in map(Path, ("/Volumes", "/mnt", "/media", "/run/media")) if path.is_dir()]
            disks = [disk for mount in mounts for disk in mount.iterdir()]
            places = {path.resolve() for path in [Path.home(), Path(tempfile.gettempdir()), Path("/tmp"), *linked, *disks, *args.root] if path.is_dir()} - {Path("/")}
            # The walk over the home folder skips ~/Library, so a place inside it needs its own.
            places = [path for path in places if LIBRARY in path.parents or not any(other in path.parents for other in places)]
            live = owned({digest for _, digest in stacks}, places)
        except OSError as error:
            print(f"    ! could not search for wp-env projects, volumes kept: {error}")
            live, stacks, failed = set(), {}, 1
        for project, digest in list(stacks):
            if digest in live:
                if args.kept:
                    print(f"  kept      volumes  {project}  (its project is still there)")
                del stacks[project, digest]

    groups = [(project, volumes) for (project, _), volumes in sorted(stacks.items())]
    if anonymous:
        groups.append(("unnamed", anonymous))
    for label, volumes in groups:
        print(f"  volumes   {label}  ({len(volumes)} unattached)")
        for name in volumes if args.yes else []:
            result = subprocess.run(["docker", "volume", "rm", name], capture_output=True, text=True)
            if result.returncode:
                print(f"    ! volume {name}: {result.stderr.strip().splitlines()[0] if result.stderr.strip() else 'failed'}")
                failed = 1
    return failed


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        print(f"    ! could not inspect Docker volumes: {error}")
        sys.exit(1)

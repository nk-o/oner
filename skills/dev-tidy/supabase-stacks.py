#!/usr/bin/env python3
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import sys

MOUNTS = [Path(p) for p in ("/Volumes", "/mnt", "/media", "/run/media")]


def exists(path):
    try:
        os.lstat(path)
        return True
    except (FileNotFoundError, NotADirectoryError):
        return False


def project_gone(root):
    if not root.is_absolute():
        raise ValueError("relative project path")
    if exists(root):
        return False
    parent = next(p for p in root.parents if exists(p))
    # A link that leads nowhere is how a home folder on an unplugged disk looks.
    if not parent.is_dir() or parent == Path("/") or any(mount in root.parents for mount in MOUNTS):
        raise ValueError("project volume may be unmounted")
    return True


def running(stack):
    processes = subprocess.run(["ps", "-axww", "-o", "command="], capture_output=True, text=True, check=True).stdout
    if stack.name in processes:
        return True
    holders = subprocess.run(["lsof", "-t", "--", str(stack / "owner.lock")], capture_output=True, text=True)
    if holders.stdout.strip():
        return True
    for pidfile in stack.glob("data/**/postmaster.pid"):
        try:
            os.kill(int(pidfile.read_text().split()[0]), 0)
            return True
        except ProcessLookupError:
            pass
    return False


# The CLI reserves ports per stack here and has no command that releases one.
def release_ports(stack):
    database = stack.parent.parent / "ports.sqlite"
    if not database.exists():
        return
    connection = sqlite3.connect(database, timeout=5)
    try:
        with connection:
            connection.execute("DELETE FROM reservation WHERE state_root = ? AND stack_id = ?",
                               (str(stack.parent), stack.name))
    finally:
        connection.close()


def check(stack):
    """Return the missing project's path, or raise ValueError with the reason to keep the stack."""
    root = Path(json.loads((stack / "state.json").read_text())["identity"]["projectRoot"])
    if not project_gone(root):
        raise ValueError(f"project {root} is still there")
    if running(stack):
        raise ValueError("still running")
    return root


# state.json goes last, so a stack left half removed is still recognized on the next run.
def remove(stack):
    release_ports(stack)
    for entry in stack.iterdir():
        if entry.name == "state.json":
            continue
        if entry.is_dir() and not entry.is_symlink():
            shutil.rmtree(entry)
        else:
            entry.unlink()
    shutil.rmtree(stack)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--yes", action="store_true")
    parser.add_argument("--kept", action="store_true")
    parser.add_argument("--keep", action="append", default=[], type=Path)
    args = parser.parse_args()
    home = Path.home() / ".supabase/stacks"
    if not home.is_dir():
        return 0
    removed = size = failed = 0
    for stack in sorted(home.resolve().iterdir()):
        if stack.is_symlink() or not re.fullmatch(r"[0-9a-f]{64}", stack.name):
            continue
        try:
            if any(path == stack or stack in path.parents for path in args.keep):
                raise ValueError("kept by --keep")
            check(stack)
            kb = int(subprocess.run(["du", "-skx", str(stack)], capture_output=True, text=True).stdout.split()[0])
            root = check(stack)
        except (OSError, ValueError, KeyError, TypeError, IndexError, subprocess.SubprocessError) as error:
            if args.kept:
                print(f"  kept      supabase {stack.name[:12]}  ({error or type(error).__name__})")
            continue
        print(f"  supabase  {stack.name[:12]}  ({kb // 1024}M)  {root}")
        if args.yes:
            try:
                remove(stack)
            except (OSError, sqlite3.Error) as error:
                print(f"    ! could not remove {stack}: {error}")
                failed += 1
                continue
        removed += 1
        size += kb
    if removed:
        print(f"Supabase stacks: {removed}, {size // 1024}M. Apply: {str(args.yes).lower()}.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())

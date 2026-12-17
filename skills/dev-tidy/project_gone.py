#!/usr/bin/env python3
"""Tell a deleted project folder from one whose disk is not there. Exit 0 only for a deleted one."""
import os
from pathlib import Path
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
    removable = [mount for mount in MOUNTS if mount in root.parents]
    mounted = any(os.path.ismount(p) for p in [parent, *parent.parents] if any(m in p.parents for m in removable))
    # A link that leads nowhere is how a home folder on an unplugged disk looks.
    if parent == Path("/") or not parent.is_dir() or (removable and not mounted):
        raise ValueError("project disk may be unmounted")
    return True


if __name__ == "__main__":
    try:
        sys.exit(0 if project_gone(Path(sys.argv[1])) else 1)
    except (OSError, ValueError):
        sys.exit(1)

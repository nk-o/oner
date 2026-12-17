#!/usr/bin/env python3
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys


OFFICIAL_REPOSITORIES = {
    "alpine", "ghost", "mariadb", "mysql", "nginx", "node", "php",
    "phpmyadmin", "postgres", "redis", "ubuntu", "wordpress",
}
DIGEST = re.compile(r"sha256:[a-f0-9]{64}")


def docker(*args):
    return subprocess.run(["docker", *args], check=True, capture_output=True, text=True, timeout=30).stdout


def public_repository(repository):
    short = repository
    for prefix in ("docker.io/", "index.docker.io/"):
        short = short.removeprefix(prefix)
    short = short.removeprefix("library/")
    if short in OFFICIAL_REPOSITORIES:
        return "docker.io/library/" + short
    if repository == "mcr.microsoft.com/playwright" or re.fullmatch(
        r"(?:public\.ecr\.aws/supabase/|ghcr\.io/supabase/cli/)[a-z0-9_-]+", repository
    ):
        return repository
    return None


def engine():
    identity = docker("info", "--format", "{{.ID}}").strip()
    if not identity:
        raise ValueError("Docker engine ID unavailable")
    return identity


def image_rows():
    ids = set(docker("image", "ls", "--quiet", "--no-trunc").split())
    if not ids:
        return {}
    rows = json.loads(docker("image", "inspect", *sorted(ids)))
    by_id = {row["Id"]: row for row in rows}
    if set(by_id) != ids or any(not DIGEST.fullmatch(image_id) for image_id in ids):
        raise ValueError("Docker image inventory changed or could not be verified")
    return by_id


def images_in_use():
    ids = set(docker("container", "ls", "--all", "--quiet", "--no-trunc").split())
    if not ids:
        return set()
    rows = json.loads(docker("container", "inspect", *sorted(ids)))
    if {row["Id"] for row in rows} != ids or any(not DIGEST.fullmatch(row["Image"]) for row in rows):
        raise ValueError("Docker container inventory changed or could not be verified")
    for row in rows:
        mount_sets = (row.get("Mounts"), row.get("HostConfig", {}).get("Mounts"))
        if any(mount.get("Type") == "image" for mounts in mount_sets for mount in mounts or []):
            raise ValueError("Docker image mounts do not expose their pinned image IDs. Cleanup skipped.")
    return {row["Image"] for row in rows}


def image_tags(row):
    return sorted(tag for tag in row.get("RepoTags") or [] if tag != "<none>:<none>")


def references(row):
    tags = image_tags(row)
    if len(tags) != 1:
        return {}
    repository = public_repository(tags[0].rsplit(":", 1)[0])
    if not repository:
        return {}
    digests = set()
    for value in row.get("RepoDigests") or []:
        name, _, digest = value.partition("@")
        if public_repository(name) != repository or not DIGEST.fullmatch(digest):
            return {}
        digests.add(repository + "@" + digest)
    return {repository: sorted(digests)} if digests else {}


def require_buildx():
    try:
        docker("buildx", "version")
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
        raise ValueError("Docker Buildx is required to verify published image digests") from error


def first_published(digests):
    for digest in digests:
        try:
            docker("buildx", "imagetools", "inspect", digest)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            continue
        return digest
    return None


def verified_references(candidates):
    choices = sorted({tuple(refs) for refs in candidates})
    with ThreadPoolExecutor(max_workers=6) as pool:
        return dict(zip(choices, pool.map(first_published, choices)))


def preview(path):
    require_buildx()
    identity = engine()
    used = images_in_use()
    eligible = {image_id: references(row) for image_id, row in image_rows().items() if image_id not in used}
    published = verified_references(refs for repos in eligible.values() for refs in repos.values())
    entries = []
    for image_id, row in image_rows().items():
        repos = eligible.get(image_id)
        if not repos or references(row) != repos:
            continue
        digests = [published[tuple(refs)] for refs in repos.values()]
        if all(digests):
            entries.append({"id": image_id, "tags": image_tags(row), "digests": digests})
    if engine() != identity:
        raise ValueError("Docker engine changed during preview")
    used = images_in_use()
    entries = [entry for entry in entries if entry["id"] not in used]
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w") as file:
        json.dump({"version": 1, "engine": identity, "images": entries}, file, indent=2)
        file.write("\n")
    for entry in entries:
        for tag in entry["tags"]:
            print("  docker-image ", tag)
    print(f"Would remove {len(entries)} reproducible Docker image(s).")


def read_plan(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd) as file:
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise ValueError("Docker preview must be a private regular file")
        plan = json.load(file)
    if plan["version"] != 1 or not isinstance(plan["images"], list) or not plan["engine"]:
        raise ValueError("Invalid Docker preview")
    seen = set()
    for entry in plan["images"]:
        image_id = entry["id"]
        if not DIGEST.fullmatch(image_id) or image_id in seen:
            raise ValueError("Invalid or repeated Docker image ID in preview")
        seen.add(image_id)
        tags = entry["tags"]
        if not isinstance(tags, list) or len(tags) != 1:
            raise ValueError("Invalid Docker tags in preview")
        digests = entry["digests"]
        repositories = {public_repository(tag.rsplit(":", 1)[0]) for tag in tags}
        parsed = [digest.partition("@") for digest in digests]
        if not parsed or any(not DIGEST.fullmatch(digest) for _, _, digest in parsed) or (
            {name for name, _, _ in parsed} != repositories or None in repositories
        ):
            raise ValueError("Invalid Docker registry digests in preview")
    return plan


def apply(path):
    plan = read_plan(path)
    if engine() != plan["engine"]:
        raise ValueError("Docker preview belongs to a different engine")
    used = images_in_use()
    current = image_rows()
    planned = []
    for entry in plan["images"]:
        image_id = entry["id"]
        if image_id not in current:
            continue
        row = current[image_id]
        if image_id in used or image_tags(row) != entry["tags"] or not set(entry["digests"]) <= {
            digest for choices in references(row).values() for digest in choices
        }:
            raise ValueError("Docker image tags or container references changed. Preview again.")
        planned.append(entry)
    if planned:
        require_buildx()
    published = verified_references([digest] for entry in planned for digest in entry["digests"])
    removed = held = 0
    for entry in planned:
        if any(not published[(digest,)] for digest in entry["digests"]):
            print("  kept       ", ", ".join(entry["tags"]), "(published digest unavailable)", flush=True)
            held += 1
            continue
        image_id = entry["id"]
        if engine() != plan["engine"] or image_id in images_in_use():
            raise ValueError("Docker engine or container references changed. Preview again.")
        (row,) = json.loads(docker("image", "inspect", image_id))
        if row["Id"] != image_id or image_tags(row) != entry["tags"] or not set(entry["digests"]) <= {
            digest for choices in references(row).values() for digest in choices
        }:
            raise ValueError("Docker image references changed. Preview again.")
        docker("image", "rm", "--no-prune", "--", image_id)
        print("  removed   ", entry["tags"][0], flush=True)
        removed += 1
    print(f"Removed {removed} reproducible Docker image(s). Held {held} with unavailable digests.")


def main():
    parser = argparse.ArgumentParser(description="Preview or remove verified unused public Docker images.")
    parser.add_argument("plan", type=Path)
    parser.add_argument("--yes", action="store_true")
    args = parser.parse_args()
    try:
        (apply if args.yes else preview)(args.plan)
    except (OSError, ValueError, TypeError, KeyError, AttributeError, subprocess.SubprocessError) as error:
        print(f"Docker image cleanup stopped. {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

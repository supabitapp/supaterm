import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rename_rules import rename_content

FROZEN_THROUGH = 50
ALIGNED_FROM = 137
DIR = "apps/server/src/persistence/Migrations"
ROOT = Path(__file__).resolve().parents[4]
ENTRY = re.compile(r'^\s*\[(\d+), "(\w+)", Migration(\d+)\],$', re.M)
IMPORT = re.compile(r'^import Migration(\d+) from "\./Migrations/(\d+_\w+)\.ts";$', re.M)
FILE = re.compile(r"^(\d+)_(\w+)\.ts$")


def upstream_migrations(upstream: str, ref: str) -> dict[int, str]:
    names = subprocess.run(
        ["git", "-C", upstream, "ls-tree", "--name-only", f"{ref}:{DIR}"], capture_output=True, text=True, check=True
    ).stdout.split()
    return {int(m[1]): m[2] for m in map(FILE.match, names) if m and int(m[1]) >= ALIGNED_FROM}


def fork_migrations(problems: list[str]) -> dict[int, str]:
    text = (ROOT / "apps/server/src/persistence/Migrations.ts").read_text()
    files = {int(binding): file for binding, file in IMPORT.findall(text)}
    entries = {}
    for id_, name, binding in ENTRY.findall(text):
        id_ = int(id_)
        if FROZEN_THROUGH < id_ < ALIGNED_FROM:
            problems.append(f"{id_}_{name}: ids {FROZEN_THROUGH + 1} to {ALIGNED_FROM - 1} stay empty")
        if int(binding) != id_ or files.get(int(binding)) != f"{id_:03d}_{name}":
            problems.append(f"{id_}_{name}: entry runs Migration{binding} from {files.get(int(binding))}")
        if id_ >= ALIGNED_FROM:
            entries[id_] = name
    return entries


def main() -> int:
    parser = argparse.ArgumentParser(
        description=f"Check that fork migrations from {ALIGNED_FROM} on match upstream's ids and names, and list files that differ from renamed upstream."
    )
    parser.add_argument("--upstream", default=os.path.expanduser("~/code/github.com/pingdotgg/t3code"), help="upstream clone (default: %(default)s)")
    parser.add_argument("--ref", required=True, help="upstream commit the port sweeps through")
    args = parser.parse_args()

    problems: list[str] = []
    upstream = upstream_migrations(args.upstream, args.ref)
    fork = fork_migrations(problems)
    for id_ in sorted(upstream.keys() | fork.keys()):
        theirs, ours = upstream.get(id_), fork.get(id_)
        if ours is None:
            problems.append(f"{id_}_{theirs}: missing; port it or register an empty entry for a skip")
        elif theirs is None:
            problems.append(f"{id_}_{ours}: migration ids are reserved for upstream. See SQLite migrations in SKILL.md")
        elif theirs != ours:
            problems.append(f"{id_}: named {ours}, upstream {theirs}")
        else:
            path = f"{DIR}/{id_:03d}_{ours}.ts"
            source = subprocess.run(["git", "-C", args.upstream, "show", f"{args.ref}:{path}"], capture_output=True, check=True).stdout
            if rename_content(source) != (ROOT / path).read_bytes():
                print(f"differs from renamed upstream, review: {path}")
    for problem in problems:
        print(f"error: {problem}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

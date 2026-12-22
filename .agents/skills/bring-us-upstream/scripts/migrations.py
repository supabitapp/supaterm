import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rename_rules import rename_content

EMPTY_IDS = range(51, 137)
FIRST_COMPARED = 137
DIR = "apps/server/src/persistence/Migrations"
ROOT = Path(__file__).resolve().parents[4]
POLICY = Path(__file__).resolve().parents[1] / "policy.md"
ENTRY = re.compile(r'\[\s*(\d+),\s*"(\w+)",\s*\(\)\s*=>\s*import\("\./Migrations/(\d+_\w+)\.ts"\),?\s*\]')
FILE = re.compile(r"^(\d+)_(\w+)\.ts$")


def upstream_migrations(upstream: str, ref: str) -> list[tuple[int, str]]:
    names = subprocess.run(
        ["git", "-C", upstream, "ls-tree", "--name-only", f"{ref}:{DIR}"], capture_output=True, text=True, check=True
    ).stdout.split()
    return sorted((int(m[1]), m[2]) for m in map(FILE.match, names) if m and int(m[1]) >= FIRST_COMPARED)


def fork_migrations(problems: list[str]) -> dict[str, int]:
    text = (ROOT / "apps/server/src/persistence/Migrations.ts").read_text()
    entries: dict[str, int] = {}
    last = 0
    for id_, name, file in ENTRY.findall(text):
        id_ = int(id_)
        if id_ in EMPTY_IDS:
            problems.append(f"{id_}_{name}: ids {EMPTY_IDS[0]} to {EMPTY_IDS[-1]} stay empty")
        if id_ <= last:
            problems.append(f"{id_}_{name}: follows {last}; take the next free id")
        if file != f"{id_:03d}_{name}":
            problems.append(f"{id_}_{name}: entry loads {file}")
        if id_ >= FIRST_COMPARED:
            if name in entries:
                problems.append(f"{id_}_{name}: name already used by {entries[name]}")
            entries[name] = id_
        last = id_
    return entries


def skipped_migrations() -> set[str]:
    section = POLICY.read_text().split("### migration-skips\n", 1)[1]
    line = next(line for line in section.splitlines() if line.startswith("- skipped:"))
    return set(re.findall(r"`(\d+_\w+)`", line))


def main() -> int:
    parser = argparse.ArgumentParser(
        description=f"Check that every upstream migration from {FIRST_COMPARED} on is ported by name or listed under migration-skips in policy.md, and list ported files to review."
    )
    parser.add_argument("--upstream", default=os.path.expanduser("~/code/github.com/pingdotgg/t3code"), help="upstream clone (default: %(default)s)")
    parser.add_argument("--ref", required=True, help="upstream commit the port sweeps through")
    args = parser.parse_args()

    problems: list[str] = []
    fork = fork_migrations(problems)
    skipped = skipped_migrations()
    own = dict(fork)
    previous = 0
    for upstream_id, name in upstream_migrations(args.upstream, args.ref):
        theirs = f"{upstream_id:03d}_{name}"
        id_ = own.pop(name, None)
        if id_ is None:
            if theirs not in skipped:
                problems.append(f"upstream {theirs}: missing; port it at the next free id or list it under migration-skips in policy.md")
            continue
        ours = f"{id_:03d}_{name}"
        if theirs in skipped:
            problems.append(f"upstream {theirs}: listed under migration-skips but ported as {ours}")
        if id_ < previous:
            print(f"review: {ours} runs before an earlier upstream migration, ported as {previous}")
        previous = max(previous, id_)
        source = subprocess.run(["git", "-C", args.upstream, "show", f"{args.ref}:{DIR}/{theirs}.ts"], capture_output=True, check=True).stdout
        if rename_content(source) != (ROOT / DIR / f"{ours}.ts").read_bytes():
            print(f"review: {ours} differs from renamed upstream {theirs}")
    for name, id_ in own.items():
        print(f"Supaterm only: {id_:03d}_{name}")
    for problem in problems:
        print(f"error: {problem}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rename_rules import rename_content

FIRST_COMPARED = 137
MANIFEST = "apps/server/src/persistence/Migrations.ts"
DIR = "apps/server/src/persistence/Migrations"
ROOT = Path(__file__).resolve().parents[4]
POLICY = Path(__file__).resolve().parents[1] / "policy.md"
ENTRY = re.compile(r'\[\s*(\d+),\s*"(\w+)",\s*\(\)\s*=>\s*import\("\./Migrations/(\d+_\w+)\.ts"\),?\s*\]')
FILE = re.compile(r"^(\d+)_(\w+)\.ts$")
SKIPPED = re.compile(r"^### migration-skips\n\n- skipped: (.*)$", re.M)


def git(repo: str | Path, *args: str) -> bytes:
    return subprocess.run(["git", "-C", repo, *args], capture_output=True, check=True).stdout


def label(id_: int, name: str) -> str:
    return f"{id_:03d}_{name}"


def main() -> int:
    parser = argparse.ArgumentParser(
        description=f"Check that migrations only append to origin/main and that every upstream migration from {FIRST_COMPARED} on is ported by name or listed under migration-skips in policy.md. Lists ported files to review."
    )
    parser.add_argument("--upstream", default=os.path.expanduser("~/code/github.com/pingdotgg/t3code"), help="upstream clone (default: %(default)s)")
    parser.add_argument("--ref", required=True, help="upstream commit the port sweeps through")
    args = parser.parse_args()

    problems: list[str] = []
    on_main = [(int(id_), name) for id_, name, _ in ENTRY.findall(git(ROOT, "show", f"origin/main:{MANIFEST}").decode())]
    entries = []
    ported: dict[str, int] = {}
    for id_, name, file in ENTRY.findall((ROOT / MANIFEST).read_text()):
        entry = (int(id_), name)
        if file != label(*entry):
            problems.append(f"{label(*entry)}: entry loads {file}")
        if name in ported:
            problems.append(f"{label(*entry)}: name already used by {label(ported[name], name)}")
        entries.append(entry)
        ported[name] = entry[0]

    for entry in on_main:
        if entry not in entries:
            problems.append(f"{label(*entry)}: on origin/main but not here; update the branch, restore it and move the clashing entry to the next free id")
    added = [entry for entry in entries if entry not in on_main]
    for expected, entry in enumerate(added, on_main[-1][0] + 1):
        if entry[0] != expected:
            problems.append(f"{label(*entry)}: the next free id is {expected}")

    skipped = re.findall(r"`(\d+_\w+)`", SKIPPED.search(POLICY.read_text())[1])
    files = git(args.upstream, "ls-tree", "--name-only", f"{args.ref}:{DIR}").decode().split()
    upstream = sorted((int(m[1]), m[2]) for m in map(FILE.match, files) if m and int(m[1]) >= FIRST_COMPARED)
    previous = 0
    for upstream_id, name in upstream:
        theirs = label(upstream_id, name)
        id_ = ported.get(name)
        if id_ is None:
            if theirs not in skipped:
                problems.append(f"upstream {theirs}: missing; port it at the next free id or list it under migration-skips in policy.md")
            continue
        ours = label(id_, name)
        if theirs not in skipped:
            if id_ < previous:
                problems.append(f"{ours}: runs before an earlier upstream migration, ported as {previous}")
            previous = max(previous, id_)
        if rename_content(git(args.upstream, "show", f"{args.ref}:{DIR}/{theirs}.ts")) != (ROOT / DIR / f"{ours}.ts").read_bytes():
            print(f"review: {ours} differs from renamed upstream {theirs}")

    upstream_names = {name for _, name in upstream}
    for id_, name in entries:
        if id_ >= FIRST_COMPARED and name not in upstream_names:
            print(f"Supaterm only: {label(id_, name)}")
    for problem in problems:
        print(f"error: {problem}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

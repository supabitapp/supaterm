import argparse
import collections
import os
import pathlib
import re
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rename_rules import rename_content, rename_path

ROOTS = ("apps/server/src/", "packages/")
SKIP = re.compile(r"(\.test\.|\.testkit\.|/fixtures/|/__|\.browser\.|/generated/|/_generated/|schema\.gen|/meta\.gen|\.d\.ts$)")
LIT = re.compile(r'"((?:[^"\\\n]|\\.)*)"|\'((?:[^\'\\\n]|\\.)*)\'|`((?:[^`\\]|\\.)*)`', re.S)


def prose(text: str) -> list[str]:
    out = []
    for match in LIT.finditer(text):
        body = next(group for group in match.groups() if group is not None)
        for fragment in re.split(r"\$\{[^}]*\}", body):
            fragment = " ".join(fragment.replace("\\n", " ").split())
            if len(fragment) >= 40 and fragment.count(" ") >= 5 and re.search(r"[a-z]{3,} [a-z]{2,}", fragment):
                out.append(fragment)
    return out


def wanted(path: str) -> bool:
    return path.startswith(ROOTS) and path.endswith((".ts", ".tsx")) and "/src/" in path and not SKIP.search(path)


def git(repo: str, *args: str) -> bytes:
    return subprocess.run(["git", "-C", repo, *args], capture_output=True, check=True).stdout


def upstream_text(upstream: str, ref: str, path: str) -> str:
    return rename_content(git(upstream, "show", f"{ref}:{path}")).decode(errors="replace")


def fork_files(fork: str) -> dict[str, str]:
    files = {}
    for root in ("apps/server/src", "packages"):
        for file in pathlib.Path(fork, root).rglob("*"):
            relative = str(file.relative_to(fork))
            if "node_modules" not in relative and file.is_file() and wanted(relative):
                files[relative] = file.read_text(encoding="utf8", errors="replace")
    return files


def report(rows: dict[str, list[str]], header: str) -> int:
    total = sum(len(fragments) for fragments in rows.values())
    print(f"# {header} fragments={total} files={len(rows)}")
    for path in sorted(rows, key=lambda key: -len(rows[key])):
        print(f"\n## {path} ({len(rows[path])})")
        for fragment in rows[path]:
            print("  - " + fragment[:400])
    return 1 if total else 0


def tree(args) -> int:
    fork = fork_files(args.fork)
    fork_prose = collections.defaultdict(set)
    for path, text in fork.items():
        for fragment in prose(text):
            fork_prose[fragment].add(path)
    upstream_prose = collections.defaultdict(set)
    for path in git(args.upstream, "ls-tree", "-r", "--name-only", args.ref).decode().splitlines():
        if not wanted(path):
            continue
        renamed = rename_path(path.encode()).decode()
        if renamed not in fork:
            continue
        for fragment in prose(upstream_text(args.upstream, args.ref, path)):
            upstream_prose[fragment].add(renamed)
    rows = collections.defaultdict(list)
    if args.direction == "missing":
        for fragment, paths in upstream_prose.items():
            if fragment not in fork_prose:
                for path in paths:
                    rows[path].append(fragment)
    else:
        for fragment, paths in fork_prose.items():
            if fragment not in upstream_prose:
                for path in paths:
                    rows[path].append(fragment)
    return report(rows, f"tree ref={args.ref} direction={args.direction}")


def delta(args) -> int:
    fork_all = " ".join(" ".join(fork_files(args.fork).values()).replace("\\n", " ").split())
    rows = collections.defaultdict(list)
    for path in git(args.upstream, "diff", "--name-only", args.base, args.tip).decode().splitlines():
        if not wanted(path):
            continue
        renamed = rename_path(path.encode()).decode()
        try:
            before = set(prose(upstream_text(args.upstream, args.base, path)))
        except subprocess.CalledProcessError:
            before = set()
        try:
            after = prose(upstream_text(args.upstream, args.tip, path))
        except subprocess.CalledProcessError:
            continue
        for fragment in after:
            if fragment not in before and fragment not in fork_all:
                rows[renamed].append(fragment)
    return report(rows, f"delta {args.base}..{args.tip}")


def main() -> int:
    fork_default = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True).stdout.strip()
    parser = argparse.ArgumentParser(description="Find agent-facing prose that differs between upstream and the fork after renames. Discovery only: it normalizes whitespace and ignores short strings.")
    parser.add_argument("--upstream", default=os.path.expanduser("~/code/github.com/pingdotgg/t3code"))
    parser.add_argument("--fork", default=fork_default)
    sub = parser.add_subparsers(dest="command", required=True)
    tree_parser = sub.add_parser("tree", help="compare upstream at REF with the fork's working tree")
    tree_parser.add_argument("ref")
    tree_parser.add_argument("--direction", choices=["missing", "extra"], default="missing", help="missing: upstream prose absent in the fork; extra: fork prose absent upstream")
    tree_parser.set_defaults(run=tree)
    delta_parser = sub.add_parser("delta", help="prose added upstream in BASE..TIP that the fork lacks")
    delta_parser.add_argument("base")
    delta_parser.add_argument("tip")
    delta_parser.set_defaults(run=delta)
    args = parser.parse_args()
    return args.run(args)


if __name__ == "__main__":
    sys.exit(main())

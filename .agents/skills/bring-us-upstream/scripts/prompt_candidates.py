import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rename_rules import rename_content, rename_path

ROOTS = ("apps/server/src/", "packages/")
SKIP = re.compile(r"(\.test\.|\.testkit\.|/fixtures/|/__|\.browser\.|/generated/|/_generated/|schema\.gen|/meta\.gen|\.d\.ts$)")
LITERAL = re.compile(r'"((?:[^"\\\n]|\\.)*)"|\'((?:[^\'\\\n]|\\.)*)\'|`((?:[^`\\]|\\.)*)`', re.S)


def prose(text: str) -> set[str]:
    out = set()
    for match in LITERAL.finditer(text):
        body = next(group for group in match.groups() if group is not None)
        for fragment in re.split(r"\$\{[^}]*\}", body):
            fragment = " ".join(fragment.replace("\\n", " ").split())
            if len(fragment) >= 40 and fragment.count(" ") >= 5 and re.search(r"[a-z]{3,} [a-z]{2,}", fragment):
                out.add(fragment)
    return out


def upstream_prose(upstream: str, ref: str, path: str) -> set[str]:
    result = subprocess.run(["git", "-C", upstream, "show", f"{ref}:{path}"], capture_output=True)
    return prose(rename_content(result.stdout).decode(errors="replace")) if result.returncode == 0 else set()


def main() -> int:
    parser = argparse.ArgumentParser(description="List string literals that read like agent-facing prose, added upstream in BASE..TIP and absent from the matching fork file after renames. Candidates only: whitespace is normalized and short strings are ignored, so byte-compare what it finds.")
    parser.add_argument("--upstream", default=os.path.expanduser("~/code/github.com/pingdotgg/t3code"))
    parser.add_argument("--fork", default=subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True).stdout.strip())
    parser.add_argument("base")
    parser.add_argument("tip")
    args = parser.parse_args()
    changed = subprocess.run(["git", "-C", args.upstream, "diff", "--name-only", args.base, args.tip], capture_output=True, text=True, check=True).stdout.split()
    candidates, unmatched = {}, []
    for path in changed:
        if not path.startswith(ROOTS) or not path.endswith((".ts", ".tsx")) or SKIP.search(path):
            continue
        added = upstream_prose(args.upstream, args.tip, path) - upstream_prose(args.upstream, args.base, path)
        if not added:
            continue
        renamed = rename_path(path.encode()).decode()
        fork_file = Path(args.fork, renamed)
        if not fork_file.exists():
            unmatched.append(renamed)
            continue
        fork_text = " ".join(fork_file.read_text(encoding="utf8", errors="replace").replace("\\n", " ").split())
        missing = sorted(fragment for fragment in added if fragment not in fork_text)
        if missing:
            candidates[renamed] = missing
    print(f"# {args.base}..{args.tip}: {sum(map(len, candidates.values()))} candidates in {len(candidates)} files, {len(unmatched)} files absent in the fork")
    for path, fragments in sorted(candidates.items()):
        print(f"\n## {path}")
        for fragment in fragments:
            print("  - " + fragment[:300])
    if unmatched:
        print("\n## absent in the fork, review by hand")
        for path in sorted(unmatched):
            print("  - " + path)
    return 1 if candidates or unmatched else 0


if __name__ == "__main__":
    sys.exit(main())

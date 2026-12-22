from __future__ import annotations

import argparse
import collections
import fnmatch
import functools
import json
import os
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rename_rules import rename_content, rename_path

SKILL = Path(__file__).resolve().parent.parent
SYNC = SKILL / "sync.json"
POLICY = SKILL / "policy.md"
DECISIONS = {"Bring", "Adapt", "Skip"}
AI_IDENTITY = re.compile(
    r"noreply@(anthropic\.com|openai\.com|cursor\.com|commandcode\.ai|google\.com|x\.ai|z\.ai)|@openai\.com|assistant@local|@local\.test|bot@|\[bot\]|\+ai@|"
    r"\b(claude|codex|copilot|cursor ?agent|gpt|grok|gemini|devin|ai assistant|commandcodebot|codesmith|agent)\b",
    re.I,
)
PERSON = re.compile(r"^\s*(.+?)\s*<([^>]+)>\s*$")


def fail(message: str) -> int:
    print(f"error: {message}", file=sys.stderr)
    return 1


def git(repo: str, *args: str, check: bool = True) -> str:
    result = subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True)
    if check and result.returncode != 0:
        raise SystemExit(f"error: git {' '.join(args)} failed in {repo}\n{result.stderr.strip()}")
    return result.stdout


def is_ancestor(repo: str, ancestor: str, descendant: str) -> bool:
    return subprocess.run(["git", "-C", repo, "merge-base", "--is-ancestor", ancestor, descendant]).returncode == 0


def resolve(repo: str, ref: str) -> str:
    sha = git(repo, "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}", check=False).strip()
    if not sha:
        raise SystemExit(f"error: {ref} is not a commit in {repo}")
    return sha


def commits(repo: str, base: str, tip: str) -> list[str]:
    return git(repo, "rev-list", "--reverse", "--topo-order", f"{base}..{tip}").split()


def count(repo: str, base: str, tip: str) -> int:
    return int(git(repo, "rev-list", "--count", f"{base}..{tip}"))


def policy_globs() -> list[tuple[str, list[str]]]:
    entries, entry_id = [], None
    for line in POLICY.read_text().splitlines():
        if line.startswith("### "):
            entry_id = line[4:].strip()
        elif entry_id and line.startswith("- paths:"):
            entries.append((entry_id, re.findall(r"`([^`]+)`", line)))
    return entries


def covering_entry(files: list[str], policy: list[tuple[str, list[str]]]) -> str:
    for entry_id, globs in policy:
        if files and all(any(fnmatch.fnmatchcase(file, glob) for glob in globs) for file in files):
            return entry_id
    return ""


def coauthor_block(repo: str, shas: list[str]) -> list[str]:
    if not shas:
        return []
    log = git(repo, "log", "--no-walk=unsorted", "--format=%an <%ae>%x1d%(trailers:key=Co-authored-by,valueonly,separator=%x1d)%x1e", *shas)
    names = collections.defaultdict(collections.Counter)
    for person in re.split(r"[\x1d\x1e]", log):
        match = PERSON.match(person)
        if match and not AI_IDENTITY.search(person):
            names[match.group(2).lower()][match.group(1)] += 1
    return sorted(f"Co-authored-by: {counter.most_common(1)[0][0]} <{email}>" for email, counter in names.items())


def latest_nightly(repo: str, base: str) -> str | None:
    tags = git(repo, "tag", "--list", "v*-nightly.*", "--contains", base, "--sort=-creatordate").split()
    return tags[0] if tags and resolve(repo, tags[0]) != base else None


def capped_target(repo: str, base: str, target: str, limit: int) -> str | None:
    chain = git(repo, "rev-list", "--reverse", "--topo-order", "--ancestry-path", f"{base}..{target}").split()
    low, high, best = 0, len(chain) - 1, None
    while low <= high:
        middle = (low + high) // 2
        if count(repo, base, chain[middle]) <= limit:
            best, low = chain[middle], middle + 1
        else:
            high = middle - 1
    return best


def cmd_range(args) -> int:
    repo = args.upstream
    git(repo, "fetch", "--quiet", "--force", "--tags", "origin")
    base = resolve(repo, json.loads(SYNC.read_text())["sweptThrough"])
    target_ref = args.target or latest_nightly(repo, base) or "origin/main"
    target = resolve(repo, target_ref)
    if not is_ancestor(repo, base, target):
        return fail(f"sweptThrough {base[:10]} is not an ancestor of {target_ref} ({target[:10]}). Pick a target that descends from it.")
    total = count(repo, base, target)
    if total == 0:
        print(f"Nothing to port: {target_ref} is already swept.")
        return 0
    if total > args.max:
        capped = capped_target(repo, base, target, args.max)
        if capped is None:
            return fail(f"no commit between {base[:10]} and {target_ref} covers at most {args.max} commits. Raise --max.")
        target_ref, target = f"{target_ref} capped at --max {args.max}", capped
    shas = commits(repo, base, target)
    out = Path(args.out or Path.home() / ".supaterm" / "scratch" / f"upstream-sync-{base[:10]}-{target[:10]}")
    out.mkdir(parents=True, exist_ok=True)
    policy = policy_globs()
    absorbed = collections.Counter()
    log = git(repo, "log", "--reverse", "--topo-order", "--name-only", "--format=\x1e%H%x1f%an%x1f%ad%x1f%s", "--date=short", f"{base}..{target}")
    rows = ["sha\tauthor\tdate\tsubject\tpolicy"]
    for record in log.split("\x1e")[1:]:
        header, *files = record.strip("\n").split("\n")
        entry = covering_entry([file for file in files if file], policy)
        absorbed[entry] += bool(entry)
        rows.append(f"{header.replace(chr(0x1f), chr(9))}\t{entry}")
    (out / "inventory.tsv").write_text("\n".join(rows) + "\n")
    ledger = out / "ledger.tsv"
    if ledger.exists():
        kept = [line.split("\t", 1)[0] for line in ledger.read_text().splitlines()[1:] if line.strip()]
        if kept != shas:
            return fail(f"{ledger} lists {len(kept)} commits that do not match this sweep's {len(shas)}. Move it aside or pass another --out.")
        print(f"kept existing {ledger}")
    else:
        ledger.write_text("sha\tdecision\tnote\n" + "".join(f"{sha}\t\t\n" for sha in shas))
    print(f"base     {base}  (sync.json)")
    print(f"target   {target}  ({target_ref})")
    print(f"commits  {len(shas)} of {total} available")
    print(f"out      {out}")
    print("         inventory.tsv  every commit, with the policy entry whose paths cover all of its files")
    print("         ledger.tsv     fill decision (Bring|Adapt|Skip) and note for every row")
    for entry_id, hits in absorbed.most_common():
        if hits:
            print(f"policy   {hits:4d}  {entry_id}")
    for line in git(repo, "log", "--reverse", "--format=%h %s", f"{base}..origin/main").splitlines():
        if line.split(" ", 1)[1].lower().startswith("revert"):
            print(f"revert   {line}")
    return 0


def read_ledger(repo: str, path: str) -> tuple[dict[str, tuple[str, str]], list[str]]:
    rows, problems = {}, []
    for number, line in enumerate(Path(path).read_text().splitlines(), 1):
        if not line.strip() or line.startswith("sha\t"):
            continue
        sha, decision, note = (line.split("\t") + ["", ""])[:3]
        full = git(repo, "rev-parse", "--verify", "--quiet", f"{sha}^{{commit}}", check=False).strip()
        if not full:
            problems.append(f"line {number}: {sha!r} is not an upstream commit")
            continue
        if full in rows:
            problems.append(f"line {number}: {sha[:10]} appears twice")
        if decision not in DECISIONS:
            problems.append(f"line {number}: {sha[:10]} has decision {decision!r}, expected Bring, Adapt or Skip")
        if decision == "Skip" and not note.strip():
            problems.append(f"line {number}: {sha[:10]} is a Skip without a reason")
        rows[full] = (decision, note)
    return rows, problems


def cmd_advance(args) -> int:
    repo = args.upstream
    sync = json.loads(SYNC.read_text())
    base = resolve(repo, sync["sweptThrough"])
    through = resolve(repo, args.through)
    if base == through or not is_ancestor(repo, base, through):
        return fail(f"{through[:10]} does not descend from sweptThrough {base[:10]}")
    expected = set(commits(repo, base, through))
    rows, problems = read_ledger(repo, args.ledger)
    problems += [f"missing from ledger: {sha[:10]} {git(repo, 'log', '-1', '--format=%s', sha).strip()}" for sha in sorted(expected - rows.keys())]
    problems += [f"not in {base[:10]}..{through[:10]}: {sha[:10]}" for sha in sorted(rows.keys() - expected)]
    if problems:
        for problem in problems[:50]:
            print(problem, file=sys.stderr)
        if len(problems) > 50:
            print(f"... and {len(problems) - 50} more", file=sys.stderr)
        return fail(f"ledger rejected for {base[:10]}..{through[:10]} ({len(expected)} commits). Every commit needs exactly one Bring, Adapt or Skip row; a selective port never advances sweptThrough.")
    decisions = collections.Counter(decision for decision, _ in rows.values())
    sync["sweptThrough"] = through
    SYNC.write_text(json.dumps(sync, indent=2) + "\n")
    print(f"sweptThrough {base[:10]} -> {through[:10]}: {len(expected)} commits, " + ", ".join(f"{decisions[d]} {d}" for d in sorted(DECISIONS)))
    return 0


def cmd_attribution(args) -> int:
    repo = args.upstream
    rows, problems = read_ledger(repo, args.ledger)
    if problems:
        for problem in problems:
            print(problem, file=sys.stderr)
        return fail("fix the ledger first")
    expected = coauthor_block(repo, [sha for sha, (decision, _) in rows.items() if decision in ("Bring", "Adapt")])
    if not args.check:
        print("\n".join(expected))
        return 0
    fork = git(".", "rev-parse", "--show-toplevel").strip()
    trailers = git(fork, "log", "--format=%(trailers:key=Co-authored-by,valueonly,separator=%x1d)%x1e", args.check)
    people = [person for person in re.split(r"[\x1d\x1e]", trailers) if PERSON.match(person)]
    present = {PERSON.match(person).group(2).lower() for person in people}
    ai = sorted({person.strip() for person in people if AI_IDENTITY.search(person)})
    missing = [line for line in expected if PERSON.match(line.removeprefix("Co-authored-by:")).group(2).lower() not in present]
    for line in missing:
        print(f"missing  {line}")
    for person in ai:
        print(f"ai       Co-authored-by: {person}")
    print(f"{len(expected) - len(missing)}/{len(expected)} upstream authors credited in {args.check}, {len(ai)} AI trailers")
    return 1 if missing or ai else 0


def git_bytes(repo: str, *args: str) -> bytes:
    result = subprocess.run(["git", "-C", repo, *args], capture_output=True)
    if result.returncode != 0:
        raise SystemExit(f"error: git {' '.join(args)} failed in {repo}\n{result.stderr.decode(errors='replace').strip()}")
    return result.stdout


@functools.cache
def file_lines(repo: str, commit: str, path: bytes) -> list[bytes] | None:
    blob = subprocess.run([b"git", b"-C", repo.encode(), b"show", commit.encode() + b":" + path], capture_output=True)
    return [line.strip() for line in rename_content(blob.stdout).split(b"\n")] if blob.returncode == 0 else None


def added_lines(repo: str, sha: str) -> list[tuple[bytes, list[bytes]]]:
    diff = ["diff-tree", "-r", "--root", "--no-commit-id", "-m", "--no-renames", "--diff-filter=d"]
    paths = git_bytes(repo, *diff, "--name-only", "-z", sha).split(b"\0")[:-1]
    patches = re.split(rb"(?m)^diff --git ", git_bytes(repo, *diff, "-p", "--unified=0", "--no-ext-diff", "--no-textconv", "--no-color", sha))[1:]
    added = []
    for path, patch in zip(paths, patches, strict=True):
        hunks = [(int(start), int(length or 1)) for start, length in re.findall(rb"(?m)^@@ -\S+ \+(\d+)(?:,(\d+))? @@", patch)]
        source = file_lines(repo, sha, path) if hunks else None
        added.append((path, [line for start, length in hunks for line in (source or [])[max(start - 1, 0) : start - 1 + length] if re.search(rb"[\w\x80-\xff]", line)]))
    return added


def upstream_moves(repo: str, sha: str, target: str) -> dict[bytes, bytes]:
    fields = git_bytes(repo, "diff", "--name-status", "-z", "-M", "-l0", "--diff-filter=R", sha, target).split(b"\0")
    return dict(zip(fields[1::3], fields[2::3]))


def cmd_landed(args) -> int:
    repo = args.upstream
    if not args.commits and not args.ledger:
        return fail("name upstream commits or pass --ledger")
    named = [resolve(repo, ref) for ref in args.commits]
    rows, problems = read_ledger(repo, args.ledger) if args.ledger else ({}, [])
    if problems:
        print("\n".join(problems), file=sys.stderr)
        return fail("fix the ledger first")
    target = resolve(repo, args.target)
    fork_repo = git(".", "rev-parse", "--show-toplevel").strip()
    fork = resolve(fork_repo, args.fork)
    absent = 0
    for sha in dict.fromkeys(named + [sha for sha, (decision, _) in rows.items() if decision != "Skip"]):
        moves = None
        for path, lines in added_lines(repo, sha):
            if not lines:
                continue
            current_path, current = path, file_lines(repo, target, path)
            if current is None:
                moves = upstream_moves(repo, sha, target) if moves is None else moves
                current_path = moves.get(path, path)
                current = file_lines(repo, target, current_path)
            local, here = rename_path(current_path), file_lines(fork_repo, fork, rename_path(current_path))
            if here is None and current_path != path:
                local, here = rename_path(path), file_lines(fork_repo, fork, rename_path(path))
            upstream_count, fork_count = collections.Counter(current or []), collections.Counter(here or [])
            missing = [line for line in dict.fromkeys(lines) if fork_count[line] < upstream_count[line]]
            rewritten = sum(line not in upstream_count for line in dict.fromkeys(lines)) if sha in named else 0
            absent += len(missing)
            if not missing and not rewritten:
                continue
            print(f"{sha[:10]}  {local.decode(errors='replace')}" + (f"  (no such file here, {len(missing)} lines)" if here is None else ""))
            for line in missing if here is not None else []:
                print(f"    {line.decode(errors='replace')}")
            if rewritten:
                print(f"    [{rewritten} added lines changed or moved upstream after this commit]")
    print(f"{absent} added lines still in upstream {target[:10]} are absent from {fork[:10]}")
    return 1 if absent else 0


def positive(value: str) -> int:
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return number


def main() -> int:
    parser = argparse.ArgumentParser(description="Track and verify upstream t3code sweeps. sync.json holds the upstream commit through which every change has been classified.")
    parser.add_argument("--upstream", default=os.path.expanduser("~/code/github.com/pingdotgg/t3code"), help="upstream clone (default: %(default)s)")
    sub = parser.add_subparsers(dest="command", required=True)
    range_parser = sub.add_parser("range", help="fetch upstream, pin the next sweep and write its inventory and blank ledger")
    range_parser.add_argument("--target", help="upstream ref to sweep to (default: newest nightly tag past sweptThrough, else origin/main)")
    range_parser.add_argument("--max", type=positive, default=500, help="cap the sweep at this many commits (default: %(default)s)")
    range_parser.add_argument("--out", help="output directory (default: ~/.supaterm/scratch/upstream-sync-<base>-<target>)")
    range_parser.set_defaults(run=cmd_range)
    advance_parser = sub.add_parser("advance", help="move sweptThrough after checking the ledger classifies every commit in the range exactly once")
    advance_parser.add_argument("--ledger", required=True)
    advance_parser.add_argument("--through", required=True)
    advance_parser.set_defaults(run=cmd_advance)
    attribution_parser = sub.add_parser("attribution", help="print the Co-authored-by block for Bring and Adapt rows, or check fork commits carry it")
    attribution_parser.add_argument("--ledger", required=True)
    attribution_parser.add_argument("--check", metavar="REVISIONS", help="fork revision range to check, e.g. origin/main..HEAD")
    attribution_parser.set_defaults(run=cmd_attribution)
    landed_parser = sub.add_parser("landed", help="list lines upstream commits added that upstream still has more often than the fork")
    landed_parser.add_argument("commits", nargs="*", help="upstream commits to check")
    landed_parser.add_argument("--ledger", help="also check every Bring and Adapt row")
    landed_parser.add_argument("--target", required=True, help="upstream ref the port reached; lines it no longer has are ignored")
    landed_parser.add_argument("--fork", default="HEAD", help="fork ref to check (default: %(default)s)")
    landed_parser.set_defaults(run=cmd_landed)
    args = parser.parse_args()
    return args.run(args)


if __name__ == "__main__":
    sys.exit(main())

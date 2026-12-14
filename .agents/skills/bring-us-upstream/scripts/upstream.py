import argparse
import collections
import fnmatch
import json
import os
import re
import subprocess
import sys
from pathlib import Path

SKILL = Path(__file__).resolve().parent.parent
SYNC = SKILL / "sync.json"
POLICY = SKILL / "policy.md"
DECISIONS = {"Bring", "Adapt", "Skip"}
AI_IDENTITY = re.compile(
    r"noreply@anthropic\.com|@openai\.com|noreply@cursor\.com|noreply@commandcode\.ai|assistant@local|\[bot\]|"
    r"\b(claude|codex|copilot|cursor ?agent|gpt|grok|gemini|ai assistant|commandcodebot)\b",
    re.I,
)
TRAILER = re.compile(r"^Co-authored-by:\s*(.+?)\s*<([^>]+)>\s*$", re.I | re.M)


def fail(message: str) -> int:
    print(f"error: {message}", file=sys.stderr)
    return 1


def git(repo: str, *args: str, check: bool = True) -> str:
    result = subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True)
    if check and result.returncode != 0:
        raise SystemExit(f"error: git {' '.join(args)} failed in {repo}\n{result.stderr.strip()}")
    return result.stdout


def read_sync() -> dict:
    return json.loads(SYNC.read_text())


def is_ancestor(repo: str, ancestor: str, descendant: str) -> bool:
    return subprocess.run(["git", "-C", repo, "merge-base", "--is-ancestor", ancestor, descendant]).returncode == 0


def resolve(repo: str, ref: str) -> str:
    sha = git(repo, "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}", check=False).strip()
    if not sha:
        raise SystemExit(f"error: {ref} is not a commit in {repo}")
    return sha


def commits(repo: str, base: str, tip: str) -> list[str]:
    return git(repo, "rev-list", "--reverse", "--topo-order", f"{base}..{tip}").split()


def parse_policy() -> list[dict]:
    entries, current = [], None
    for line in POLICY.read_text().splitlines():
        heading = re.match(r"^### (\S+)", line)
        if heading:
            current = {"id": heading.group(1), "kind": "", "paths": []}
            entries.append(current)
            continue
        if current is None:
            continue
        field = re.match(r"^- (\w+):\s*(.*)$", line)
        if field and field.group(1) == "kind":
            current["kind"] = field.group(2).strip()
        if field and field.group(1) == "paths":
            current["paths"] = re.findall(r"`([^`]+)`", field.group(2))
    return entries


def matches(path: str, globs: list[str]) -> bool:
    return any(fnmatch.fnmatchcase(path, pattern) for pattern in globs)


def identities(repo: str, shas: list[str]) -> list[tuple[str, str]]:
    found = []
    for sha in shas:
        body = git(repo, "show", "-s", "--format=%an%x1f%ae%x1f%B", sha)
        name, email, message = body.split("\x1f", 2)
        found.append((name, email))
        found.extend(TRAILER.findall(message))
    return found


def coauthor_block(people: list[tuple[str, str]]) -> list[str]:
    names = collections.defaultdict(collections.Counter)
    for name, email in people:
        if not AI_IDENTITY.search(f"{name} <{email}>"):
            names[email.lower()][name] += 1
    return sorted(f"Co-authored-by: {counter.most_common(1)[0][0]} <{email}>" for email, counter in names.items())


def latest_nightly(repo: str, base: str) -> str | None:
    for tag in git(repo, "tag", "--list", "v*-nightly.*", "--sort=-creatordate").split():
        sha = resolve(repo, tag)
        if sha != base and is_ancestor(repo, base, sha):
            return tag
    return None


def cmd_range(args) -> int:
    repo = args.upstream
    git(repo, "fetch", "--quiet", "--tags", "origin")
    base = resolve(repo, read_sync()["sweptThrough"])
    target_ref = args.target or latest_nightly(repo, base) or "origin/main"
    target = resolve(repo, target_ref)
    if not is_ancestor(repo, base, target):
        return fail(f"sweptThrough {base[:10]} is not an ancestor of {target_ref} ({target[:10]}). Pick a target that descends from it.")
    shas = commits(repo, base, target)
    if not shas:
        print(f"Nothing to port: {target_ref} is already swept.")
        return 0
    capped = len(shas) > args.max
    if capped:
        target = shas[args.max - 1]
        target_ref = target
        shas = commits(repo, base, target)
    out = Path(args.out or Path.home() / ".supaterm" / "scratch" / f"upstream-sync-{base[:10]}-{target[:10]}")
    out.mkdir(parents=True, exist_ok=True)
    policy = parse_policy()
    absorbed = collections.Counter()
    log = git(repo, "log", "--reverse", "--topo-order", "--name-only", "--format=\x1e%H%x1f%an%x1f%ad%x1f%s", "--date=short", f"{base}..{target}")
    with open(out / "inventory.tsv", "w") as inventory:
        inventory.write("sha\tauthor\tdate\tsubject\tpolicy\n")
        for record in log.split("\x1e")[1:]:
            header, *files = record.strip("\n").split("\n")
            sha, author, date, subject = header.split("\x1f")
            files = [file for file in files if file]
            hit = next((entry["id"] for entry in policy if entry["paths"] and files and all(matches(file, entry["paths"]) for file in files)), "")
            if hit:
                absorbed[hit] += 1
            inventory.write(f"{sha}\t{author}\t{date}\t{subject}\t{hit}\n")
    ledger = out / "ledger.tsv"
    if ledger.exists():
        print(f"kept existing {ledger}")
    else:
        ledger.write_text("sha\tdecision\tnote\n" + "".join(f"{sha}\t\t\n" for sha in shas))
    block = coauthor_block(identities(repo, shas))
    (out / "coauthors.txt").write_text("\n".join(block) + "\n")
    print(f"base     {base}  (sync.json)")
    print(f"target   {target}  ({target_ref}{', capped at --max' if capped else ''})")
    print(f"commits  {len(shas)}")
    print(f"authors  {len(set(git(repo, 'log', '--format=%ae', f'{base}..{target}').split()))} commit authors, {len(block)} human co-authors after AI filtering")
    print(f"out      {out}")
    print("         inventory.tsv  every commit, with the policy entry whose paths cover all of its files")
    print("         ledger.tsv     fill decision (Bring|Adapt|Skip) and note for every row, then run advance")
    print("         coauthors.txt  trailer block for the import commit; attribution recomputes it from the ledger")
    if absorbed:
        print("policy entries covering whole commits:")
        for entry_id, count in absorbed.most_common():
            print(f"  {count:4d}  {entry_id}")
    if capped:
        print(f"Backlog exceeds {args.max} commits. Port this sweep, advance, then run range again.")
    return 0


def read_ledger(repo: str, path: str) -> tuple[dict[str, tuple[str, str]], list[str]]:
    rows, problems = {}, []
    for number, line in enumerate(Path(path).read_text().splitlines(), 1):
        if not line.strip() or line.startswith("sha\t"):
            continue
        sha, decision, note = (line.split("\t") + ["", ""])[:3]
        if len(sha) < 7:
            problems.append(f"line {number}: sha {sha!r} is too short")
            continue
        full = git(repo, "rev-parse", "--verify", "--quiet", f"{sha}^{{commit}}", check=False).strip()
        if not full:
            problems.append(f"line {number}: {sha} is not an upstream commit")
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
    sync = read_sync()
    base = resolve(repo, sync["sweptThrough"])
    through = resolve(repo, args.through)
    if not is_ancestor(repo, base, through) or base == through:
        return fail(f"{through[:10]} does not descend from sweptThrough {base[:10]}")
    expected = set(commits(repo, base, through))
    rows, problems = read_ledger(repo, args.ledger)
    missing = sorted(expected - rows.keys())
    unexpected = sorted(rows.keys() - expected)
    problems += [f"missing from ledger: {sha[:10]} {git(repo, 'log', '-1', '--format=%s', sha).strip()}" for sha in missing]
    problems += [f"not in {base[:10]}..{through[:10]}: {sha[:10]}" for sha in unexpected]
    if problems:
        for problem in problems[:50]:
            print(problem, file=sys.stderr)
        if len(problems) > 50:
            print(f"... and {len(problems) - 50} more", file=sys.stderr)
        return fail(f"ledger rejected for {base[:10]}..{through[:10]} ({len(expected)} commits). Every commit needs exactly one Bring, Adapt or Skip row; a selective port never advances sweptThrough.")
    counts = collections.Counter(decision for decision, _ in rows.values())
    sync["sweptThrough"] = through
    SYNC.write_text(json.dumps(sync, indent=2) + "\n")
    print(f"sweptThrough {base[:10]} -> {through[:10]}: {len(expected)} commits, " + ", ".join(f"{counts[d]} {d}" for d in sorted(DECISIONS)))
    return 0


def cmd_attribution(args) -> int:
    repo = args.upstream
    rows, problems = read_ledger(repo, args.ledger)
    if problems:
        for problem in problems:
            print(problem, file=sys.stderr)
        return fail("fix the ledger first")
    landed = [sha for sha, (decision, _) in rows.items() if decision in ("Bring", "Adapt")]
    expected = coauthor_block(identities(repo, landed))
    if not args.check:
        print("\n".join(expected))
        return 0
    fork = git(".", "rev-parse", "--show-toplevel").strip()
    messages = git(fork, "log", "--format=%B", args.check)
    present = {email.lower() for _, email in TRAILER.findall(messages)}
    ai = sorted({f"{name} <{email}>" for name, email in TRAILER.findall(messages) if AI_IDENTITY.search(f"{name} <{email}>")})
    missing = [line for line in expected if re.search(r"<([^>]+)>", line).group(1).lower() not in present]
    for line in missing:
        print(f"missing  {line}")
    for line in ai:
        print(f"ai       Co-authored-by: {line}")
    print(f"{len(expected) - len(missing)}/{len(expected)} upstream authors credited in {args.check}, {len(ai)} AI trailers")
    return 1 if missing or ai else 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Track and verify upstream t3code sweeps. sync.json holds the upstream commit through which every change has been classified.")
    parser.add_argument("--upstream", default=os.path.expanduser("~/code/github.com/pingdotgg/t3code"), help="upstream clone (default: %(default)s)")
    sub = parser.add_subparsers(dest="command", required=True)
    range_parser = sub.add_parser("range", help="fetch upstream, pin the next sweep and write its inventory, blank ledger and co-author block")
    range_parser.add_argument("--target", help="upstream ref to sweep to (default: newest nightly tag past sweptThrough, else origin/main)")
    range_parser.add_argument("--max", type=int, default=300, help="cap the sweep at this many commits (default: %(default)s)")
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
    args = parser.parse_args()
    return args.run(args)


if __name__ == "__main__":
    sys.exit(main())

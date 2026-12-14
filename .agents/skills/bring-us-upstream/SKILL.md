---
name: bring-us-upstream
description: Port upstream t3code changes into Supaterm in consecutive sweeps tracked by sync.json, defaulting to upstream's implementation and asking only about real divergences.
---

# Bring upstream changes

Use this skill to sync or port code from upstream t3code. Ports run daily as consecutive sweeps of at most about 300 commits.

## State

- [sync.json](sync.json): `sweptThrough` is the upstream commit through which every change has been classified. Only `scripts/upstream.py advance` writes it. Never infer the baseline from trailers, PR titles, merge-bases or the upstream clone's `HEAD`.
- [policy.md](policy.md): standing never, deferred and fork-design rules. People edit it. A selective port may add entries but never touches `sync.json`.
- Per-sweep work (inventory, ledger, notes, scripts) lives outside the repo, under the directory `range` prints. Attach the final ledger to the PR.

The upstream clone defaults to `~/code/github.com/pingdotgg/t3code` (`gj get github.com/pingdotgg/t3code`). Pass `--upstream` to use another.

## 1. Pin the sweep

Run `python3 -I .agents/skills/bring-us-upstream/scripts/upstream.py range`. It fetches upstream and reads the base from `sync.json`. The target is the newest nightly tag past the base, or `origin/main`. It caps the sweep at `--max` commits and writes `inventory.tsv`, a blank `ledger.tsv` and `coauthors.txt`. Use `--target` when the maintainer names a release or commit.

Before classifying, list open and recently merged fork PRs that touch the same files, so the port lands on current code.

## 2. Classify every commit

Fill every ledger row with `Bring`, `Adapt` or `Skip` and a note. Read each diff; do not rely on titles.

- Default to upstream's implementation, names and wording. Keeping Supaterm's version needs a fork-design entry in `policy.md` or a reason the maintainer approves.
- **Adapt** means upstream's behavior lands on a fork-design. Say where the fork's equivalent lives.
- **Skip** cites a policy id, or gives evidence for one of these: already present, fixes code Supaterm lacks, or reverted later in the sweep.
- When a deferred entry blocks an otherwise eligible commit, raise it as a decision.
- If upstream fixed or reverted a commit later in the sweep, classify the pair together.
- Note commits that gate features behind Labs or flags, or remove such a gate.

## 3. Propose

Send one self-contained message the maintainer can act on from a phone. Do not link local files.

- Range, commit count, and a few lines of what users get.
- Skips grouped by reason.
- At most five decisions, numbered. Each says in plain words what the user would see, the options, and your recommendation. Explain any project name the maintainer may not know.

Ask only about these:

- A new divergence from upstream.
- Removing or changing a Supaterm-only feature.
- A persisted or wire shape that older clients or servers cannot read.
- A security posture change.

Everything else proceeds on your recommendation. If you have no decisions, say so and start. If a decision goes unanswered, apply upstream and list it in the PR. The exception is a security regression or an irreversible compatibility break: those wait.

## 4. Port

- Bring the sweep in as one import commit. Its message carries the `Co-authored-by` block from `upstream.py attribution --ledger <ledger>`, which credits authors of Bring and Adapt rows and drops AI identities.
- Put Supaterm repairs and adaptations in separate commits on top.
- Resolve conflicts by keeping both sides' intent. Never take upstream's copy of a file wholesale when Supaterm has its own edits there, tests included.
- Apply renames with `scripts/rename_rules.py`. Run `--self-test` after changing it. Settle-family wire values and prose need hand resolution.
- Run `simplify` only on Supaterm-authored commits, never on upstream code.
- A selective port that brings only some features uses authored cherry-picks with their original authors, adds policy entries for what it leaves, and never runs `advance`.

## 5. Verify

All of these hold before the PR is ready:

- **Upstream landed.** Every Bring and Adapt row's added lines exist in the result, or the ledger note explains why not. Check against upstream's diff, never against the ledger alone.
- **Fork preserved.** Lines Supaterm had that this sweep's upstream changes did not touch still exist, tests and translations included. Every removal has a reason.
- **Agent-facing text.** `scripts/prompt_parity.py delta <base> <target>` finds candidates. Byte-compare every agent-facing prompt, tool description, MCP schema and returned instruction against upstream at the target, allowing only renames and policy entries.
- **Checks.** `vp run check:changed` locally, then green CI on the pushed head. CI runs affected suites that `check:changed` does not.
- **Real clients.** One pass on desktop, iOS and Android with [test-supaterm-app](../test-supaterm-app/SKILL.md) and [test-supaterm-mobile](../test-supaterm-mobile/SKILL.md). Run `vp run mobile:install` first. Keep one checklist line per user-visible change and per fork feature its conflicts touched. Use remote devices before asking the maintainer to test. Testers touch seeded state and scratch repositories only, never real projects, accounts or PRs. A line you cannot exercise stays on the checklist as unverified, with the reason.
- **Review.** One review by a different provider, covering files that differ from renamed upstream and any compatibility or security change. Run it alongside device testing, then recheck fixes.

## 6. Advance and open the PR

1. `upstream.py advance --ledger <ledger> --through <target>` refuses unless the ledger classifies every commit in the range exactly once. Commit the `sync.json` change in the port PR.
2. `upstream.py attribution --ledger <ledger> --check origin/main..HEAD` must report every upstream author credited and no AI trailers.
3. The PR lists the range, decisions, grouped skips, the checklist and unverified lines, and files any follow-ups as issues.
4. Merge with a merge commit, never squash, so the import commit keeps its trailers. Reverting the port PR reverts `sync.json` with it.

## Known traps

- The upstream clone's local `main` goes stale. `range` reads `origin/main` and tags after fetching.
- Use Node 24, the version pinned in `package.json` engines. Some APIs exist only on Node 26 and pass locally but fail in CI.
- HandoffGit tests read the machine's global git config. Compare a failure against `origin/main` before chasing it.
- Dev seeding skips databases over 500 MiB. Run `vp run migrate-dev-db` or use a fixture.
- The pre-commit hook rejects files over 2 MB, which drops large dependency patches. Flag them in the proposal.
- Background commands stop after two hours. Restart long-lived dev servers and Metro rather than waiting on them.

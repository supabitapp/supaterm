---
name: bring-us-upstream
description: Port upstream t3code changes into Supaterm in consecutive sweeps tracked by sync.json, defaulting to upstream's implementation and asking only about real divergences.
---

# Bring upstream changes

Use this skill to sync or port code from upstream t3code. Ports run daily as consecutive sweeps of at most about 300 commits.

## State

- [sync.json](sync.json): `sweptThrough` is the upstream commit through which every change has been classified. Only `scripts/upstream.py advance` writes it. Never infer the baseline from trailers, PR titles, merge-bases or the upstream clone's `HEAD`.
- [policy.md](policy.md): standing never, deferred and fork-design rules. A selective port may add entries but never touches `sync.json`.
- Per-sweep work (inventory, ledger, notes, scripts) stays outside the repo. Attach the final ledger to the PR.

Scripts take `--help`. They default to the upstream clone at `~/code/github.com/pingdotgg/t3code` (`gj get github.com/pingdotgg/t3code`).

## 1. Pin the sweep

Run `python3 -I -B .agents/skills/bring-us-upstream/scripts/upstream.py range`. Pass `--target` when the maintainer names a release or commit. Before classifying, list open and recently merged fork PRs that touch the same files, so the port lands on current code.

## 2. Classify every commit

Fill every ledger row with `Bring`, `Adapt` or `Skip` and a note. Read each diff; do not rely on titles.

- Default to upstream's implementation, names and wording. Keeping Supaterm's version needs a fork-design entry in `policy.md` or a reason the maintainer approves.
- **Adapt** means upstream's behavior lands on a fork design. Say where the fork's equivalent lives.
- **Skip** cites a policy id, or gives evidence for one of these: already present, fixes code Supaterm lacks, or reverted later in the sweep.
- When a deferred entry blocks an otherwise eligible commit, raise it as a decision.
- If upstream fixed or reverted a commit later in the sweep, classify the pair together.
- Note commits that gate features behind Labs or flags, or remove such a gate.
- Never link, comment on, or open issues or PRs against upstream without the maintainer's explicit approval.

## 3. Propose

Send one self-contained message the maintainer can act on from a phone. Do not link local files.

- Range, commit count, and a few lines of what users get.
- Skips grouped by reason.
- At most five decisions, numbered. Each says in plain words what the user would see, the options, and your recommendation. Explain any project name the maintainer may not know.
- When screenshots would clarify a decision or headline change, attach upstream's result next to Supaterm's current UI so the maintainer can compare at a glance.

Ask only about these:

- A new divergence from upstream.
- Removing or changing a Supaterm-only feature.
- A persisted or wire shape that older clients or servers cannot read.
- A security posture change.

Everything else proceeds on your recommendation. If you have no decisions, say so and start. If a decision goes unanswered, apply upstream and list it in the report. The exception is a security regression or an irreversible compatibility break: those wait.

## 4. Port

- Bring the sweep in as one import commit. Its message ends with the block from `upstream.py attribution --ledger <ledger>`.
- Put Supaterm repairs and adaptations in separate commits on top.
- Resolve conflicts by keeping both sides' intent. Never take upstream's copy of a file wholesale when Supaterm has its own edits there, tests included.
- Apply renames with `scripts/rename_rules.py`. Run `--self-test` after changing it. Resolve every `settled` literal it reports on stderr; SQL and persisted values compare at runtime, so typecheck misses them.
- Migrations from 137 on keep upstream's file name, id and entry line. A sweep ports every upstream migration in its range. When policy skips one, register an empty entry under its id and name; that id can never come back. A selective port that needs a migration resolves every upstream id below it first, the same way. Adapt only what the fork's schema needs, such as `done` literals or objects that `ensureUnrecordedSchema` used to create. Never give a fork-only change a migration id; put it in `ensureUnrecordedSchema` and make it safe to rerun. `scripts/migrations.py --ref <target>` must pass. Review each file it lists as differing from upstream.
- Run `simplify` only on Supaterm-authored commits, never on upstream code.
- A selective port that brings only some features uses authored cherry-picks with their original authors, adds policy entries for what it leaves, and never runs `advance`.

## 5. Verify

All of these hold before you report the port ready:

- **Upstream landed.** Every Bring and Adapt row's added lines exist in the result, or the ledger note explains why not. Check against upstream's diff, never against the ledger alone.
- **Fork preserved.** Lines Supaterm had that this sweep's upstream changes did not touch still exist, tests and translations included. Every removal has a reason.
- **Agent-facing text.** `scripts/prompt_candidates.py <base> <target>` lists candidates. Byte-compare every agent-facing prompt, tool description, MCP schema and returned instruction against upstream at the target, allowing only renames and policy entries.
- **Checks.** `vp run check:changed` passes before you push. When a PR is authorized, CI on its final head must be green too, because CI runs suites `check:changed` does not.
- **Real clients.** One pass on desktop, iOS and Android with [test-supaterm-app](../test-supaterm-app/SKILL.md) and [test-supaterm-mobile](../test-supaterm-mobile/SKILL.md). Keep one checklist line per user-visible change and per fork feature its conflicts touched. Use remote devices before asking the maintainer to test. Testers touch seeded state and scratch repositories only, never real projects, accounts or PRs. A line you cannot exercise stays on the checklist as unverified, with the reason.
- **Review.** One review by a different provider, covering files that differ from renamed upstream and any compatibility or security change. Run it alongside device testing, then recheck fixes.

## 6. Advance

1. `upstream.py advance --ledger <ledger> --through <target>`, then commit `sync.json` with the port.
2. `upstream.py attribution --ledger <ledger> --check origin/main..HEAD` must credit every upstream author and find no AI trailers.
3. Report the range, decisions, grouped skips, the checklist and unverified lines, and a numbered list of follow-ups. Each follow-up says what is left, why, and what you recommend. Never file GitHub issues for follow-ups; the maintainer decides what to track.

Open a PR only when the maintainer asks. If the port lands through a PR, merge it with a merge commit, not a squash, so the import commit keeps its trailers. Reverting the port reverts `sync.json` with it.

## Known traps

- Use Node 24, the version pinned in `package.json` engines. Some APIs exist only on Node 26 and pass locally but fail in CI.
- HandoffGit tests read the machine's global git config. Compare a failure against `origin/main` before chasing it.
- Dev seeding skips databases over 500 MiB. Run `vp run migrate-dev-db` or use a fixture.
- The pre-commit hook rejects files over 2 MB, which drops large dependency patches. Flag them in the proposal.
- Background commands stop after two hours. Restart long-lived dev servers and Metro rather than waiting on them.

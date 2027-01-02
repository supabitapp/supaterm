---
name: bring-us-upstream
description: Review upstream t3code changes and get explicit maintainer approval before porting them into Supaterm.
---

# Bring upstream changes

Use this skill to sync or port code from upstream t3code. Ports run daily as consecutive sweeps of at most 500 commits. When more are waiting, stack the sweeps on one branch and land them as one PR. Each sweep keeps its own proposal, approval, import commit and `advance`. Record the branch's `HEAD` before each sweep as its fork baseline.

## State

- [sync.json](sync.json): `sweptThrough` is the upstream commit through which every change has been classified. Only `scripts/upstream.py advance` writes it. Never infer the baseline from trailers, PR titles, merge-bases or the upstream clone's `HEAD`.
- [policy.md](policy.md): standing never, deferred and fork-design rules. A selective port may add entries but never touches `sync.json`.
- Per-sweep work (inventory, ledger, the proposal and the maintainer's replies word for word, notes, scripts) stays outside the repo. Attach the final ledger to the PR.

Scripts take `--help`. They default to the upstream clone at `~/code/github.com/pingdotgg/t3code` (`gj get github.com/pingdotgg/t3code`).

## 1. Pin the sweep

Run `python3 -I -B .agents/skills/bring-us-upstream/scripts/upstream.py range`. Pass `--target` when the maintainer names a release or commit. Before classifying, list open and recently merged fork PRs that touch the same files, so the port lands on current code.

## 2. Classify every commit

Fill every ledger row with `Bring`, `Adapt` or `Skip` and a note. Read each diff; do not rely on titles.

- Default to upstream's implementation, names and wording. Keeping Supaterm's version needs a fork-design entry in `policy.md` or a reason the maintainer approves.
- **Adapt** means upstream's behavior lands on a fork design, or only part of the commit lands. Say where the fork's equivalent lives, and name each behavior or file left out and why.
- **Skip** means the whole commit stays out. Its note gives one of these: a **Never** entry whose `decided:` answer covers it; evidence that the change is already present, was reverted upstream, or only fixes code Supaterm lacks, naming that code; or the maintainer's answer in this sweep, written as `proposed` until it arrives. Deferred and fork-design entries do not justify a Skip.
- If upstream fixed or reverted a commit later in the sweep, classify the pair together. `range` lists every upstream revert since the last sweep, including those past the target. Most don't name the commit they undo, so read each diff to find it. When a revert past the target undoes all of a commit in the sweep, skip that commit and note the revert for the next sweep.
- Note commits that gate features behind Labs or flags, or remove such a gate.
- Never link, comment on, or open issues or PRs against upstream without the maintainer's explicit approval.

### Adopting a feature an earlier sweep skipped

Build the scope from upstream's commits before you propose it. A search for the feature's name misses the shared fixes it depends on: the workflow port searched for `workflow`, missed a two-line SQLite fix, and answering a question then locked the database.

1. In the upstream clone, run `git log <target> -- <paths>` with the paths of the feature's policy entry. Read each full diff.
2. For every shared file those commits change, run `git log -p <commit>..<target> -- <file>`. Later commits may have rewritten the lines the feature needs.
3. Propose the commits from both steps, and pass all of them to `landed` when you verify.

## 3. Propose and wait for approval

Send one self-contained message the maintainer can act on from a phone. Do not link local files. Number ports, left-out lines and decisions in one sequence, so a reply such as "3. bring" has one meaning.

- Pinned commit range, commit count, and a list of what you propose to port or adapt, by what users get. Group small fixes by area.
- **Left out**: one line for each feature or fix upstream's users get that this sweep does not bring, whether its row is Skip or Adapt. Say what it does and why it stays out. Group commits that serve the same feature. Give only counts for decided Never entries, changes already present, reverts, and changes users would not notice, such as CI. A change raised as a decision appears only there.
- Every decision. Each says in plain words what the user would see, the options, and your recommendation. Explain any project name the maintainer may not know.
- When screenshots would clarify a decision or headline change, attach upstream's result next to Supaterm's current UI so the maintainer can compare at a glance.

Only these choices need a numbered decision.

- Whether to bring an otherwise eligible commit blocked by a deferred policy entry.
- A conflict with a `decided:` entry in `policy.md`.
- A new divergence from upstream.
- Removing or changing a Supaterm-only feature.
- A persisted or wire shape that older clients or servers cannot read.
- A security posture change.

End by asking the maintainer to approve the whole proposal, including its recommendations, or specify which items to port. Stop before making any edits. Wait for the maintainer's explicit approval in reply to this proposal, even when there are no open decisions.

## 4. Port the approved scope

Port only what the maintainer approved in the pinned range. A reply that settles every item, including by dropping some, still covers the full sweep. Treat it as a selective port when items stay unresolved. Leave unresolved items pending and never advance `sync.json` past them. If anything must be added, left out or decided beyond that approval, propose it and wait before doing the affected work.

- Bring a full sweep in as one import commit. Its message ends with the block from `upstream.py attribution --ledger <ledger>`.
- Put Supaterm repairs and adaptations in separate commits on top.
- Resolve conflicts by keeping both sides' intent. Never take upstream's copy of a file wholesale when Supaterm has its own edits there, tests included.
- Apply renames with `scripts/rename_rules.py`. Run `--self-test` after changing it. Resolve every `settled` literal it reports on stderr; SQL and persisted values compare at runtime, so typecheck misses them.
- Run `simplify` only on Supaterm-authored commits, never on upstream code.
- A selective port uses cherry-picks with their original authors and never runs `advance`. Record only agreed exclusions in policy and list open decisions in the report.

### SQLite migrations

Check changes to startup, persisted data and queries even when the port adds no migration file.

- **Number the port.** Follow the migration rule in [AGENTS.md](../../../AGENTS.md). Translate every upstream id the diff carries, including the long-migration, prefetch and deadline ids in `Migrations.ts` and ids in tests. A skipped migration takes no id. List it under `migration-skips` in `policy.md` with the policy entry that excludes it. Selective ports first port or list every earlier upstream migration. A numbering clash is never a decision for the proposal.
- **Check what shipped.** Inspect stable and nightly tags and the history of reverted ports. A Git revert leaves migrated databases behind. Never reuse a shipped id or rely on editing a recorded step or its helpers to repair existing databases.
- **Prove equivalence.** Adapt SQL for fork differences such as `done` literals and objects earlier builds created outside the ledger. Before claiming an index already covers a query, compare the definitions, run the consuming SQL and inspect `EXPLAIN QUERY PLAN`. Check readers that force an index by name with `INDEXED BY`.
- **Keep one history.** Supaterm's own schema changes are ordinary migrations in the same sequence. An upgrade and its ledger entry must commit together. Check for partially installed objects and recreate required indexes after table rebuilds. Raise incompatible or irreversible changes in the proposal.
- **Require ownership.** Only the database owner may perform persistent startup work, including journal changes, statistics cleanup and repairs. A current ledger says nothing about pending repairs. A CLI that needs to migrate must acquire ownership and recheck history first.

## 5. Verify

All of these hold before you report the port ready:

- **Upstream landed.** From the repo root, on the committed port, run `python3 -I -B .agents/skills/bring-us-upstream/scripts/upstream.py landed --target <target>` with `--ledger <ledger>` for a sweep or the upstream commits for a selective port. It lists added lines that upstream still has and Supaterm lacks. Port each one, or record where Supaterm has the same behavior or which approved omission covers it: in the ledger, or in the report and PR for a selective port. Take anything else to the maintainer. "Supaterm lacks what this line needs" is not yet a reason: find the upstream commit that adds the missing part and take both back to the maintainer. Rerun after the last fix.
- **Fork preserved.** Lines Supaterm had that this sweep's upstream changes did not touch still exist, tests and translations included. Every removal has a reason.
- **Migration history.** Fetch `origin/main`, then run `python3 -I -B .agents/skills/bring-us-upstream/scripts/migrations.py --ref <target>` from the repo root. If a selective port already brought later migrations, check through that migration's upstream commit without advancing the sweep. The check must pass. Explain each line marked `review` in the ledger, and confirm each one marked `Supaterm only` is not a renamed upstream migration.
- **SQLite behavior.** For affected paths, record the following checks in the port checklist.
  - Upgrade a populated previous-release database in place and reopen it. Seed rows before the step under test. A dev import copies rows after migrations. Exercise partial installs and interrupted retries where applicable.
  - If downgrade is supported, run the previous build's reads and writes, then upgrade again. Otherwise verify refusal before any writes, including to the WAL.
  - With another server holding ownership, verify the CLI opens a current database and refuses a pending upgrade. Neither setup may change the database.
  - For slow work, verify desktop and SSH clients see migration progress and wait for startup to finish on a large database.
- **Agent-facing text.** `scripts/prompt_candidates.py <base> <target>` lists candidates. Byte-compare every agent-facing prompt, tool description, MCP schema and returned instruction against upstream at the target, allowing only renames and policy entries.
- **Checks.** `vp run check:changed` passes before you push. When a PR is authorized, CI on its final head must be green too, because CI runs suites `check:changed` does not.
- **Real clients.** One pass on desktop, iOS and Android with [test-supaterm-app](../test-supaterm-app/SKILL.md) and [test-supaterm-mobile](../test-supaterm-mobile/SKILL.md). Keep one checklist line per user-visible change and per fork feature its conflicts touched. Use remote devices before asking the maintainer to test. Testers touch seeded state and scratch repositories only, never real projects, accounts or PRs. A line you cannot exercise stays on the checklist as unverified, with the reason.
- **Testers.** Once the port is committed, split the ledger by area and give each area to one agent that did not write its code. Use Opus 5.6 at medium effort unless the maintainer names a model. For its own rows, each tester applies **Upstream landed** and **Fork preserved** against the sweep's fork baseline, checks that Skip evidence is true, and proves findings with focused tests or throwaway probes. Testers report and never edit tracked files. Confirm each finding against the source, fix the real ones, and list the rows nobody could verify.
- **Review.** One review by a different provider, covering files that differ from renamed upstream and any compatibility or security change. Run it alongside device testing, then recheck fixes.
- **Everything approved landed.** Run this last, after every fix. Split the approved proposal between fresh sub-agents that did not port. Give them the proposal, the maintainer's replies word for word and the target commit, without the ledger or your summary. Each port and decision comes back `landed` with the `path:line` or test that proves it, `partial` with what is missing, or `missing`. Each **Left out** line comes back `matches` or `differs`. One more sub-agent also gets the ledger and lists every omission that no approved **Left out** line, decision or allowed count covers. Fix each gap and check it again. Only the maintainer can drop an item. This passes when no gap remains.

## 6. Advance

1. `upstream.py advance --ledger <ledger> --through <target>`, then commit `sync.json` with the port.
2. `upstream.py attribution --ledger <ledger> --check <fork baseline>..HEAD` must credit every upstream author and find no AI trailers.
3. Report the range, the **Everything approved landed** table, the checklist and unverified lines, and a numbered list of follow-ups. Each follow-up says what is left, why, and what you recommend. Never file GitHub issues for follow-ups; the maintainer decides what to track.

Open a PR only when the maintainer asks. If the port lands through a PR, merge it with a merge commit, not a squash, so the import commit keeps its trailers. Reverting the port reverts `sync.json` with it.

## Known traps

- Use the Node version pinned in `mise.toml`. Some APIs exist only on Node 26 and pass locally but fail in CI.
- Dev seeding skips databases over 500 MiB. Run `vp run migrate-dev-db` or use a fixture.
- The pre-commit hook rejects files over 2 MB, which drops large dependency patches. Flag them in the proposal.
- `rename_rules.py` breaks the Cursor SDK patch, because minified context lines contain `t3`. Copy upstream's patch and replace only `__t3` with `__supaterm`.
- Background commands stop after two hours. Restart long-lived dev servers and Metro rather than waiting on them.

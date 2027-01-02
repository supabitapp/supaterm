import re
import sys

T3_RULES = [
    (rb"pingdotgg/t3code", b"supabitapp/supaterm"),
    (rb"t3tools/t3code", b"supabitapp/supaterm"),
    (rb"T3 Code", b"Supaterm"),
    (rb"T3_CODEX_LOGIN_", b"SUPATERM_CODEX_LOGIN_"),
    (rb"T3Code", b"Supaterm"),
    (rb"T3_CODE", b"SUPATERM"),
    (rb"T3CODE", b"SUPATERM"),
    (rb"t3[-_ ]?code", b"supaterm"),
    (rb"T3code", b"Supaterm"),
    (rb"@t3tools/", b"@supaterm/"),
    (rb"t3tools", b"supaterm"),
    (rb"t3\.codes", b"supaterm.com"),
    (rb"(?<![A-Za-z0-9])t3dev(?![A-Za-z0-9])", b"supatermDev"),
    # T3BlbkFJ is the marker inside every OpenAI API key.
    (rb"(?<![A-Z0-9])T3(?!BlbkFJ)(?=[A-Z][a-z])", b"Supaterm"),
    (rb"(?<![A-Za-z0-9])T3_", b"SUPATERM_"),
    (rb"(?<![A-Za-z0-9])T3(?![A-Za-z0-9])", b"Supaterm"),
    (rb"(?<=[a-z])T3(?![A-Za-z0-9])", b"Supaterm"),
    (rb"(?<![A-Za-z0-9])t3(?=[A-Z][a-z])", b"supaterm"),
    # Names the Cursor SDK patch and its adapter share, such as __t3in. Only one side renamed still compiles.
    (rb"(?<=__)t3(?=[a-z])", b"supaterm"),
    (rb"turn_items_stop_request_idx", b"turn_items_run_interrupt_idx"),
    (rb"(?<![A-Za-z0-9])(?<!(?<!\\)\\)t3(?![A-Za-z0-9])", b"supaterm"),
    (
        rb"(?<![A-Za-z0-9])t3(?=(?:terminal|highlights|reviewdiff|composereditor|nativecontrols|sourcetext|voicetranscription|websocket|previewtunnel|widgetexpiry|relaytunnel)(?![a-z]))",
        b"supaterm",
    ),
]

DONE_RULES = [
    (rb"AutoSettled", b"AutoDone"),
    (rb"autoSettled", b"autoDone"),
    (rb"auto-settled", b"auto-done"),
    (rb"AutoSettle(?:ment)?", b"AutoMarkDone"),
    (rb"autoSettle(?:ment)?", b"autoMarkDone"),
    (rb"AUTO_SETTLE(?:MENT)?", b"AUTO_MARK_DONE"),
    (rb"auto_settle(?:ment)?", b"auto_mark_done"),
    (rb"auto-settle(?:ment)?", b"auto-mark-done"),
    (rb"Un-settle", b"Reopen"),
    (rb"showMore(Older)?Settled", rb"showMore\1Done"),
    (rb"listedSettled", b"listedDone"),
    (rb"automaticSettlementEnabled", b"automaticMarkDoneEnabled"),
    (rb"SettlementShell", b"DoneShell"),
    (rb"UnsettledAt", b"ReopenedAt"),
    (rb"unsettledAt", b"reopenedAt"),
    (rb"unsettled_at", b"reopened_at"),
    (rb"UnsettleThread", b"ReopenThread"),
    (rb"unsettleThread", b"reopenThread"),
    (rb"\bsettleThread\b", b"markDone"),
    (rb"\bsettleOnMerge\b", b"markDoneOnMerge"),
    (rb"thread\.pull-request\.merge-settlement", b"thread.pull-request.merge-done"),
    (rb"SettledAt", b"DoneAt"),
    (rb"settledAt", b"doneAt"),
    (rb"settled_at", b"done_at"),
    (rb"(settledOverride\W{0,6}(?:!?={1,3}|IS NOT|IS|:)\s*)(['\"])settled\2", rb"\1\2done\2"),
    (rb"SettledOverride", b"DoneOverride"),
    (rb"settledOverride", b"doneOverride"),
    (rb"OlderSettled", b"OlderDone"),
    (rb"olderSettled", b"olderDone"),
    (rb"SettledShelf", b"DoneShelf"),
    (rb"settledShelf", b"doneShelf"),
    (rb"ThreadSettlement", b"ThreadDone"),
    (rb"SettledThread", b"DoneThread"),
    (rb"settledThread", b"doneThread"),
    (rb"ThreadSettled", b"ThreadDone"),
]

DOC_NUMBER = re.compile(rb"(?<=^docs/)(user/)\d\d_")
FORK_SERVICE = {
    b"bootService",
    b"pinnedRuntime",
    b"serviceLauncherClient",
    b"npmRelease",
    b"selfUpdate",
    b"servicePreflight",
    b"serviceProtection",
    b"serviceProtocol",
    b"serviceSelectionLock",
    b"userManagerOom",
}
CLOUD_IMPORT = re.compile(rb"(?<=/)cloud/(?=(?:" + b"|".join(sorted(FORK_SERVICE)) + rb")(?:\.|\"))")

T3 = [(re.compile(p), r) for p, r in T3_RULES]
SETTLED_LITERAL = re.compile(rb"([\x27\x22])settled\1")
DONE = [(re.compile(p), r) for p, r in DONE_RULES]


def _apply(rules, data: bytes) -> bytes:
    for pattern, replacement in rules:
        data = pattern.sub(replacement, data)
    return data


def rename_content(data: bytes) -> bytes:
    data = _apply(T3, data)
    data = CLOUD_IMPORT.sub(b"service/", data)
    return _apply(DONE, data)


def rename_path(path: bytes) -> bytes:
    path = _apply(T3, path)
    path = DOC_NUMBER.sub(rb"\1", path)
    prefix = b"apps/server/src/cloud/"
    if path.startswith(prefix) and path[len(prefix) :].split(b".")[0] in FORK_SERVICE:
        path = b"apps/server/src/service/" + path[len(prefix) :]
    return _apply(DONE, path)


SELF_TEST = [
    (rename_content, b"T3_CODE_HOME", b"SUPATERM_HOME"),
    (rename_content, b"T3_FOO=1", b"SUPATERM_FOO=1"),
    (rename_content, b"import { x } from '@t3tools/contracts'", b"import { x } from '@supaterm/contracts'"),
    (rename_content, b"T3_CODEX_LOGIN_LOG", b"SUPATERM_CODEX_LOGIN_LOG"),
    (rename_content, b"options.__t3in && options.__t3McpLease", b"options.__supatermin && options.__supatermMcpLease"),
    (rename_content, b"projection_turn_items_stop_request_idx", b"projection_turn_items_run_interrupt_idx"),
    (rename_content, b"Open T3 Code", b"Open Supaterm"),
    (rename_content, b"T3Logo", b"SupatermLogo"),
    (rename_content, b"{74}T3BlbkFJ[A-Za", b"{74}T3BlbkFJ[A-Za"),
    (rename_content, b"t3 serve --tailscale", b"supaterm serve --tailscale"),
    (rename_content, b'"Apples\\t3\\t"', b'"Apples\\t3\\t"'),
    (rename_content, b'"C:\\\\Users\\\\t3\\\\bin\\\\t3.cmd"', b'"C:\\\\Users\\\\supaterm\\\\bin\\\\supaterm.cmd"'),
    (rename_content, b"the promise settled", b"the promise settled"),
    (rename_content, b"unsettled", b"unsettled"),
    (rename_content, b"input.settleThread", b"input.markDone"),
    (rename_content, b"thread.settleOnMerge", b"thread.markDoneOnMerge"),
    (rename_content, b"thread.pull-request.merge-settlement", b"thread.pull-request.merge-done"),
    (rename_content, b"thread.settledAt", b"thread.doneAt"),
    (rename_content, b"row.unsettledAt", b"row.reopenedAt"),
    (rename_content, b"json_extract(payload_json, '$.settledOverride') = 'settled'", b"json_extract(payload_json, '$.doneOverride') = 'done'"),
    (rename_content, b"'$.settledOverride') IS NOT 'settled'", b"'$.doneOverride') IS NOT 'done'"),
    (rename_content, b'{ settledOverride: "settled", settledAt: old }', b'{ doneOverride: "done", doneAt: old }'),
    (rename_content, b'thread.settledOverride === "settled"', b'thread.doneOverride === "done"'),
    (rename_content, b"autoSettleDays", b"autoMarkDoneDays"),
    (rename_content, b'origin: "auto-settle"', b'origin: "auto-mark-done"'),
    (rename_content, b'id: "auto-settled"', b'id: "auto-done"'),
    (rename_content, b"const autoSettledProjection", b"const autoDoneProjection"),
    (rename_content, b"showMoreOlderSettled(listedSettledThreads)", b"showMoreOlderDone(listedDoneThreads)"),
    (rename_content, b"awaitPromptSettled", b"awaitPromptSettled"),
    (rename_content, b'from "../cloud/bootService.ts"', b'from "../service/bootService.ts"'),
    (rename_path, b"docs/user/03_remote.md", b"docs/user/remote.md"),
    (rename_path, b"docs/internals/10_web-ui.md", b"docs/internals/10_web-ui.md"),
    (rename_path, b"docs/operations/00_development.md", b"docs/operations/00_development.md"),
    (rename_path, b"apps/server/src/cloud/selfUpdate.ts", b"apps/server/src/service/selfUpdate.ts"),
    (rename_path, b"apps/server/src/cloud/CloudLink.ts", b"apps/server/src/cloud/CloudLink.ts"),
    (
        rename_path,
        b"apps/mobile/src/state/olderSettledShelf.ts",
        b"apps/mobile/src/state/olderDoneShelf.ts",
    ),
]


def self_test() -> int:
    failures = [(fn.__name__, given, want, fn(given)) for fn, given, want in SELF_TEST if fn(given) != want]
    for name, given, want, got in failures:
        print(f"FAIL {name}({given!r}) = {got!r}, want {want!r}")
    print(f"{len(SELF_TEST) - len(failures)}/{len(SELF_TEST)} rename cases pass")
    return 1 if failures else 0


def main() -> int:
    if sys.argv[1:] == ["--self-test"]:
        return self_test()
    if sys.argv[1:2] == ["--path"]:
        for path in sys.argv[2:]:
            print(rename_path(path.encode()).decode())
        return 0
    renamed = rename_content(sys.stdin.buffer.read())
    sys.stdout.buffer.write(renamed)
    for number, line in enumerate(renamed.splitlines(), 1):
        if SETTLED_LITERAL.search(line):
            print(f"settled literal, check against the fork's done value: line {number}: {line.strip()[:160].decode(errors='replace')}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())

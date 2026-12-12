# Supaterm evals

These suites measure how a model responds to the prompts and tool definitions in this checkout. All scenarios are synthetic. The harness never executes model-generated commands, connects to a Supaterm environment, or starts a provider CLI.

| Suite           | What it checks                                                                                                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mcp-tool-use`  | Device targeting and recovery, remote links and handoff, lost replies, delegation, thread management, PRs, issues, browser and visual routing, scheduling, secrets, themes, background waits, side chats, project archiving, file links and mid-turn messages |
| `pr-content`    | Diff fidelity despite historical instructions, repository policy, attribution, title conventions and intentionally empty descriptions                                                                                                                         |
| `thread-titles` | Initial and regenerated titles, linked subjects, forks, scope changes, truncated history and naming instructions                                                                                                                                              |
| `voice-cleanup` | JSON decoding, correction cues, selection replacement, terminology and preserving dictated instructions as speech                                                                                                                                             |

## Offline checks

Install dependencies with `vp i` at the repository root. Run these commands from this directory.

```sh
pnpm test
pnpm dry-run
pnpm mcp-tool-use --dry-run --case remote-send-lost-reply
```

Dry runs build requests and replay reference answers through the same decoders and graders as live runs. No credentials, model calls or output files are involved. A passing replay shows that the fixture still works. Only a live run measures model behavior.

## Live runs

Live runs spend model quota. Set `SUPATERM_EVAL_URL` to the full Chat Completions endpoint and `SUPATERM_EVAL_KEY` to its bearer key in your shell. Use HTTPS or a loopback address. No credentials are loaded from disk. Live mode requires one named suite, `--live`, a model and a new output directory. It refuses to run in CI.

```sh
pnpm voice-cleanup --live --model "$MODEL" --case spoken-correction --samples 3 --out runs/before
pnpm voice-cleanup --live --model "$MODEL" --case spoken-correction --samples 3 --baseline runs/before/results.json --out runs/after
```

Repeat `--case` to select more cases. Omitting it runs the whole suite. Samples run sequentially, defaulting to one per case and capped at ten. Each text sample makes one request. Each MCP sample makes at most one request per scripted tool result plus one for the final answer. Each request allows 2,048 completion tokens. MCP sends the entire tool catalog on every step and requires function calling. Cost depends on the endpoint and model.

A case needs a strict majority of passing samples. A failed case sets a nonzero exit code. Baselines must contain exactly one matching row per selected suite, model, case and sample. Check `summary.json` for regressions and `results.json` for individual outputs and failures. Compare the randomized alternatives in `review.json` against the rubric before opening `answer-key.json`. Keep reports under the ignored `runs/` directory.

## Fidelity and adding cases

The text suites use the shared provider operations, including prompt assembly, JSON reply decoding and sanitization. Project instructions and linked content are synthetic inputs. The runner tests the prompt-only generation path. Title keywords and dictation word comparisons are conservative, so review paraphrases and factual accuracy manually.

MCP uses the Codex additional context, advertised Supaterm schemas and parameter codecs. The shell, question card and native subagent declarations are minimal stand-ins. Cases can supply prior messages and hide tools unavailable in the simulated environment. Cases script one tool at a time and return small synthetic results. An unexpected call, invalid arguments, missing step or failed answer check ends the sample. This measures routing and recovery within the scripted scenario. It does not test handler execution, actual devices or a provider's tool discovery.

Add a case beside its suite's fixtures. For MCP, each `step` specifies a tool, reference arguments and its result. By default the decoded arguments must contain the reference fields. The optional fourth parameter replaces those checks with a partial object, including regular expressions for free text, predicates for accepted alternatives and `undefined` for fields that must be absent. Arrays match in order and must have the expected length. Use `rejectText` to reject forbidden prose even before a tool call. Add a failing example to the grader tests when introducing new checks. Use synthetic inputs throughout and never commit captured sessions, credentials or personal paths.

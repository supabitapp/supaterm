# Evals

A live eval runs a real model against Supaterm's real text or code and scores what the model does. Use one where a unit test cannot help: model output changes from run to run, and a small copy change can move it.

Write or run an eval when a change affects what a model sees or does: agent instructions, MCP tool descriptions and schemas, tool results, generated titles, or the guidance an agent gets for a feature such as Device Manager.

| Eval                            | Measures                                                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [mcp-tool-use](mcp-tool-use/)   | Whether agents use Supaterm's MCP tools correctly, including device routing and recovery, in fake threads. |
| [thread-titles](thread-titles/) | Whether generated thread titles name the right subject.                                                    |
| [pr-content](pr-content/)       | Whether PR generation describes the diff when project instructions try to redirect it.                     |
| [voice-cleanup](voice-cleanup/) | Whether optional dictation cleanup edits only the spoken text and preserves its meaning.                   |

All scenarios are synthetic. The harness never executes model-generated commands, connects to a Supaterm environment, or starts a provider CLI.

## Offline checks

Install dependencies with `mise exec -- pnpm install` at the repository root. Run these commands from this directory.

```sh
pnpm test
pnpm dry-run
pnpm mcp-tool-use --dry-run --case remote-send-lost-reply
```

Dry runs build requests and replay reference answers through the same decoders and graders as live runs. No credentials, model calls or output files are involved. A passing replay shows that the fixture still works. Only a live run measures model behavior.

## Live runs

Start with one case and one sample to check the setup. Run only the cases your change touches until they pass.

Live runs spend model quota. Set `SUPATERM_EVAL_URL` to the full Chat Completions endpoint and `SUPATERM_EVAL_KEY` to its bearer key in your shell. Use HTTPS or a loopback address. No credentials are loaded from disk. Live mode requires one named suite, `--live`, a model and a new output directory. It refuses to run in CI.

```sh
pnpm voice-cleanup --live --model "$MODEL" --case spoken-correction --samples 3 --out runs/before
pnpm voice-cleanup --live --model "$MODEL" --case spoken-correction --samples 3 --baseline runs/before/results.json --out runs/after
```

Repeat `--case` to select more cases. Omitting it runs the whole suite. Samples run sequentially, defaulting to one per case and capped at ten. Each text sample makes one request. Each MCP sample makes at most one request per scripted tool result plus one for the final answer. Each request allows 2,048 completion tokens. MCP sends the entire tool catalog on every step and requires function calling. Cost depends on the endpoint and model.

A case needs a strict majority of passing samples. A failed case sets a nonzero exit code. Baselines must contain exactly one matching row per selected suite, model, case and sample. Check `summary.json` for regressions and `results.json` for individual outputs and failures. Compare the randomized alternatives in `review.json` against the rubric before opening `answer-key.json`. Keep reports under the ignored `runs/` directory.

Live evals call paid models, so CI does not run them. CI typechecks this package and runs the graders' unit tests.

## The shape of an eval

- `evals/run.ts` is the entry point. `package.json` has a script with the eval's name.
- Cases are data, in `evals/<eval>/cases.ts`. Each case has an `id` and its checks or rubric.
- The eval imports the code under test from source. Never copy prompts, tool descriptions, or schemas into an eval. Then the eval always tests the current text.
- A live run writes results rows to `--out`, plus a summary or review file for a person.
- `mcp-tool-use/grade.test.ts`, `pr-content/grade.test.ts` and `text.test.ts` test the graders. They run in CI. When a person grades, the run hides which output is new.

## Rules for cases

- A case reproduces a real bad experience, or guards a real good one. Name its source.
- Add the case before the fix. It must fail on the old text and pass on the new text.
- If you change a case, the changed case must still fail on the text it was written against. Prefer to fix Supaterm over loosening a case.
- Add controls: cases where the correct action is ordinary work. They catch a fix that overcorrects.
- Model output varies. Run each case several times. A case fails when half or more of its samples fail. Compare against a baseline on the same model, not against an absolute score.
- No user data in cases, fixtures, or templates. Use `/workspace/app` and `acme/app`. Read every captured fixture before you commit it.
- No unreleased model details in committed files.

## Fidelity and adding cases

The text suites use the shared provider operations, including prompt assembly, JSON reply decoding and sanitization. Project instructions and linked content are synthetic inputs. The runner tests the prompt-only generation path. Title keywords and dictation word comparisons are conservative, so review paraphrases and factual accuracy manually.

MCP uses the Codex additional context, advertised Supaterm schemas and parameter codecs. The shell, question card and native subagent declarations are minimal stand-ins. Cases can supply prior messages and hide tools unavailable in the simulated environment. Cases script one tool at a time and return small synthetic results. An unexpected call, invalid arguments, missing step or failed answer check ends the sample. This measures routing and recovery within the scripted scenario. It does not test handler execution, actual devices or a provider's tool discovery.

Add a case beside its suite's fixtures. For MCP, each `step` specifies a tool, reference arguments and its result. By default the decoded arguments must contain the reference fields. The optional fourth parameter replaces those checks with a partial object, including regular expressions for free text, predicates for accepted alternatives and `undefined` for fields that must be absent. Arrays match in order and must have the expected length. Use `rejectText` to reject forbidden prose even before a tool call. Add a failing example to the grader tests when introducing new checks. Use synthetic inputs throughout and never commit captured sessions, credentials or personal paths.

## Add an eval

1. Copy the shape above from the closest eval.
2. Add the suite to `run.ts`, a script to `package.json`, and a row to the table above.
3. When a second eval needs code that one eval already has (model clients, sampling, summaries), move that code to `evals/` and use it from both. Do not build shared code before a second eval needs it.

#!/usr/bin/env node
/**
 * Updates the Claude and Codex model families that `src/provider/model-manifest.json` already
 * tracks, from models.dev and the catalog Codex ships. Default models, compatibility policies,
 * superseded models' capabilities and Antigravity stay hand-written.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ModelCapabilities, ProviderOptionDescriptor } from "@supaterm/contracts";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command } from "effect/cli";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import { applyEdits, type JSONPath, modify } from "jsonc-parser";
import { format } from "vite-plus/fmt";

import {
  type ClaudeCodeProfile,
  decodeClaudeModelAdapter,
  decodeClaudeProfileAdapter,
} from "../src/provider/ClaudeModelManifest.ts";
import { decodeCodexModelAdapter } from "../src/provider/codexModelCatalog.ts";
import { decodeManifest, type ModelManifestData } from "../src/provider/ModelManifest.ts";

const MODELS_DEV_URL = "https://models.dev/api.json";
const CODEX_MODELS_URL =
  "https://raw.githubusercontent.com/openai/codex/main/codex-rs/models-manager/models.json";

const ModelsDevCatalog = Schema.Struct({
  anthropic: Schema.Struct({
    models: Schema.Record(
      Schema.String,
      Schema.Struct({
        name: Schema.String,
        release_date: Schema.String,
        reasoning_options: Schema.optional(
          Schema.Array(
            Schema.Struct({
              type: Schema.String,
              values: Schema.optional(Schema.Array(Schema.String)),
            }),
          ),
        ),
        limit: Schema.Struct({ context: Schema.Number }),
        experimental: Schema.optional(
          Schema.Struct({
            modes: Schema.optional(Schema.Struct({ fast: Schema.optional(Schema.Unknown) })),
          }),
        ),
      }),
    ),
  }),
});
type ClaudeSource = (typeof ModelsDevCatalog.Type)["anthropic"]["models"][string];

const CodexCatalog = Schema.Struct({
  models: Schema.Array(
    Schema.Struct({
      slug: Schema.String,
      visibility: Schema.String,
      minimal_client_version: Schema.String,
    }),
  ),
});

export class ModelManifestSyncError extends Schema.TaggedError<ModelManifestSyncError>()(
  "ModelManifestSyncError",
  { detail: Schema.String },
) {
  override get message() {
    return this.detail;
  }
}

type ManifestCatalog = NonNullable<ModelManifestData["providers"]>[string];
type ManifestModel = ManifestCatalog["models"][number];

interface Release {
  readonly slug: string;
  readonly family: string;
  readonly major: number;
  readonly minor: number;
}

interface Edit {
  readonly path: JSONPath;
  readonly value: unknown;
  readonly insertAt?: number;
}

interface Plan {
  readonly edits: ReadonlyArray<Edit>;
  readonly added: ReadonlyArray<string>;
  readonly review: ReadonlyArray<string>;
}

const release = (slug: string, family: string, major: string, minor = "0"): Release => ({
  slug,
  family,
  major: Number(major),
  minor: Number(minor),
});

const parseClaudeRelease = (slug: string): Release | undefined => {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/.exec(slug);
  return match ? release(slug, match[1]!, match[2]!, match[3]) : undefined;
};

const parseCodexRelease = (slug: string): Release | undefined => {
  const match = /^gpt-(\d+)(?:\.(\d+))?-([a-z]+)$/.exec(slug);
  return match ? release(slug, match[3]!, match[1]!, match[2]) : undefined;
};

const newestOf = (releases: ReadonlyArray<Release>) =>
  releases.toSorted((a, b) => b.major - a.major || b.minor - a.minor)[0];

const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));
const parseManifest = (text: string) => decodeJson(text).pipe(Effect.flatMap(decodeManifest));

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

/** Each tracked family's newest release, beside the manifest entry it keeps or supersedes. */
const planFamilies = Effect.fnUntraced(function* (input: {
  readonly driver: string;
  readonly catalog: ManifestCatalog;
  readonly currentModels: ReadonlyArray<string>;
  readonly offered: ReadonlyArray<string>;
  readonly parse: (slug: string) => Release | undefined;
}) {
  const { catalog, driver, parse } = input;
  const offered = input.offered.flatMap((slug) => parse(slug) ?? []);
  const families = new Map<
    string,
    { readonly newest: Release; readonly entry: ManifestModel; readonly index: number }
  >();
  for (const model of catalog.models) {
    const family = parse(model.slug)?.family;
    if (model.status !== "current" || family === undefined || families.has(family)) continue;
    const listed = catalog.models.flatMap((candidate) => {
      const parsed = parse(candidate.slug);
      return parsed?.family === family ? [parsed] : [];
    });
    const ours = newestOf(listed)!;
    const available = offered.filter((candidate) => candidate.family === family);
    if (!available.some((candidate) => candidate.slug === ours.slug)) {
      return yield* new ModelManifestSyncError({
        detail: `The ${driver} source no longer lists ${ours.slug}.`,
      });
    }
    const index = catalog.models.findIndex((candidate) => candidate.slug === ours.slug);
    families.set(family, { newest: newestOf(available)!, entry: catalog.models[index]!, index });
  }

  const newestSlug = (slug: string) => families.get(parse(slug)?.family ?? "")?.newest.slug ?? slug;
  const edits: Array<Edit> = catalog.models.flatMap((model, index) => {
    const status = newestSlug(model.slug) === model.slug ? model.status : "legacy";
    return status === model.status
      ? []
      : [{ path: ["providers", driver, "models", index, "status"], value: status }];
  });
  const currentModels = [...new Set(input.currentModels.map(newestSlug))];
  if (!same(currentModels, input.currentModels)) {
    edits.push({ path: ["currentModels", driver], value: currentModels });
  }
  const chat = catalog.defaults?.chat;
  const review =
    chat !== undefined && newestSlug(chat) !== chat
      ? [`${driver} still defaults to ${chat}, which ${newestSlug(chat)} supersedes.`]
      : [];
  return { families, edits, review };
});

const CLAUDE_EFFORT_LABELS: Readonly<Record<string, string>> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra High",
  max: "Max",
};
const SUPATERM_EFFORTS = new Set(["ultracode", "ultrathink"]);

const claudeCapabilities = Effect.fnUntraced(function* (
  slug: string,
  capabilities: ModelCapabilities,
  source: ClaudeSource,
) {
  const levels = source.reasoning_options?.find((option) => option.type === "effort")?.values ?? [];
  const unknown = levels.filter((level) => CLAUDE_EFFORT_LABELS[level] === undefined);
  const descriptors = (capabilities.optionDescriptors ?? []).filter(
    (descriptor) => descriptor.id !== "fastMode",
  );
  const effortIndex = descriptors.findIndex((descriptor) => descriptor.id === "effort");
  const effort = descriptors[effortIndex];
  if (effort?.type !== "select" || levels.length === 0 || unknown.length > 0) {
    return yield* new ModelManifestSyncError({
      detail: `${slug} needs hand-written effort levels; models.dev lists [${levels.join(", ")}].`,
    });
  }
  const options = [
    ...levels.map(
      (id) =>
        effort.options.find((option) => option.id === id) ?? {
          id,
          label: CLAUDE_EFFORT_LABELS[id]!,
        },
    ),
    ...effort.options.filter(
      ({ id }) => SUPATERM_EFFORTS.has(id) && (id !== "ultracode" || levels.includes("xhigh")),
    ),
  ];
  if (!options.some((option) => option.isDefault)) {
    return yield* new ModelManifestSyncError({
      detail: `${slug} no longer offers its default effort; pick another in the manifest.`,
    });
  }
  const fastMode: ProviderOptionDescriptor = {
    id: "fastMode",
    label: "Fast Mode",
    type: "boolean",
  };
  return {
    ...capabilities,
    optionDescriptors: [
      ...descriptors.with(effortIndex, { ...effort, options }),
      ...(source.experimental?.modes?.fast === undefined ? [] : [fastMode]),
    ],
  };
});

const planClaude = Effect.fnUntraced(function* (
  manifest: ModelManifestData,
  sources: Readonly<Record<string, ClaudeSource>>,
) {
  const driver = "claudeAgent";
  const catalog = manifest.providers![driver]!;
  const plan = yield* planFamilies({
    driver,
    catalog,
    currentModels: manifest.currentModels[driver] ?? [],
    offered: Object.keys(sources),
    parse: parseClaudeRelease,
  });
  const edits = [...plan.edits];
  const review = [...plan.review];
  const added: Array<string> = [];

  for (const [family, { newest, entry, index }] of plan.families) {
    const source = sources[newest.slug]!;
    const isNew = newest.slug !== entry.slug;
    const profile = catalog.profiles[entry.profile ?? ""];
    const runtime = Option.getOrUndefined(decodeClaudeProfileAdapter(profile?.adapter ?? {}));
    if (!profile?.capabilities || !runtime?.claudeCode?.fixedContextWindowTokens) {
      return yield* new ModelManifestSyncError({
        detail: `${entry.slug} needs a profile with capabilities and a fixed context window.`,
      });
    }
    const capabilities = yield* claudeCapabilities(newest.slug, profile.capabilities, source);
    const claudeCode: ClaudeCodeProfile = {
      ...runtime.claudeCode,
      fixedContextWindowTokens: source.limit.context,
    };

    if (!isNew) {
      const path = ["providers", driver, "profiles", entry.profile!];
      if (!same(capabilities, profile.capabilities)) {
        edits.push({ path: [...path, "capabilities"], value: capabilities });
      }
      if (!same(claudeCode, runtime.claudeCode)) {
        edits.push({ path: [...path, "adapter", "claudeCode"], value: claudeCode });
      }
      const adapter = Option.getOrUndefined(decodeClaudeModelAdapter(entry.adapter ?? {}));
      if (!adapter?.claudeCode?.minVersion) {
        review.push(`${entry.slug} has no minimum Claude Code version.`);
      }
      continue;
    }

    const version = `${newest.major}.${newest.minor}`;
    const profileId = newest.slug.replace(/^claude-/, "");
    const defaultEffort = capabilities.optionDescriptors
      .flatMap((descriptor) => (descriptor.type === "select" ? descriptor.options : []))
      .find((option) => option.isDefault)?.id;
    edits.push(
      {
        path: ["providers", driver, "profiles", profileId],
        value: { capabilities, adapter: { claudeCode } },
        insertAt: Object.keys(catalog.profiles).indexOf(entry.profile!),
      },
      {
        path: ["providers", driver, "models", index, "aliases"],
        value: (entry.aliases ?? []).filter((alias) => alias !== family),
      },
      {
        path: ["providers", driver, "models", index],
        value: {
          slug: newest.slug,
          name: source.name,
          aliases: [family, `${family}-${version}`, `claude-${family}-${version}`],
          status: "current",
          releasedAt: source.release_date,
          profile: profileId,
        },
        insertAt: index,
      },
    );
    added.push(newest.slug);
    review.push(
      `${newest.slug} has no minimum Claude Code version.`,
      `${newest.slug} takes its default effort (${defaultEffort}) from ${entry.slug}.`,
    );
  }
  return { edits, added, review } satisfies Plan;
});

const planCodex = Effect.fnUntraced(function* (
  manifest: ModelManifestData,
  sources: (typeof CodexCatalog.Type)["models"],
) {
  const driver = "codex";
  const listed = sources.filter((source) => source.visibility === "list");
  const plan = yield* planFamilies({
    driver,
    catalog: manifest.providers![driver]!,
    currentModels: manifest.currentModels[driver] ?? [],
    offered: listed.map((source) => source.slug),
    parse: parseCodexRelease,
  });
  const edits = [...plan.edits];
  const added: Array<string> = [];

  for (const [family, { newest, entry, index }] of plan.families) {
    const minVersion = listed.find((source) => source.slug === newest.slug)!.minimal_client_version;
    const adapter = { codex: { minVersion } };
    if (newest.slug !== entry.slug) {
      const version = newest.minor === 0 ? newest.major : `${newest.major}.${newest.minor}`;
      const name = `GPT-${version} ${family[0]!.toUpperCase()}${family.slice(1)}`;
      edits.push({
        path: ["providers", driver, "models", index],
        value: { slug: newest.slug, name, status: "current", adapter },
        insertAt: index,
      });
      added.push(newest.slug);
    } else if (
      !Option.getOrUndefined(decodeCodexModelAdapter(entry.adapter ?? {}))?.codex?.minVersion
    ) {
      edits.push({ path: ["providers", driver, "models", index, "adapter"], value: adapter });
    }
  }
  return { edits, added, review: plan.review } satisfies Plan;
});

/** Edits the text in place so untouched entries keep their layout. */
const applyPlan = (text: string, edits: ReadonlyArray<Edit>) =>
  edits
    // Inserting shifts later siblings, so replace first and then insert from the end.
    .toSorted((a, b) => (b.insertAt ?? Infinity) - (a.insertAt ?? Infinity) || 0)
    .reduce((current, { path, value, insertAt }) => {
      const isArrayInsertion = insertAt !== undefined && typeof path.at(-1) === "number";
      return applyEdits(
        current,
        modify(current, path, value, {
          isArrayInsertion,
          ...(insertAt === undefined ? {} : { getInsertionIndex: () => insertAt }),
        }),
      );
    }, text);

const syncModelManifest = Effect.fn("syncModelManifest")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const client = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
  const target = path.join(import.meta.dirname, "../src/provider/model-manifest.json");

  const [text, modelsDev, codex] = yield* Effect.all(
    [
      fs.readFileString(target),
      client
        .get(MODELS_DEV_URL)
        .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(ModelsDevCatalog))),
      client
        .get(CODEX_MODELS_URL)
        .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(CodexCatalog))),
    ],
    { concurrency: "unbounded" },
  );
  const manifest = yield* parseManifest(text);
  const plans = [
    yield* planClaude(manifest, modelsDev.anthropic.models),
    yield* planCodex(manifest, codex.models),
  ];

  const edits = plans.flatMap((plan) => plan.edits);
  if (edits.length === 0) {
    yield* Console.log("The model manifest is up to date.");
  } else {
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    const formatted = yield* Effect.promise(() =>
      format(
        "model-manifest.json",
        applyPlan(text, [...edits, { path: ["updatedAt"], value: updatedAt }]),
      ),
    );
    if (formatted.errors.length > 0) {
      return yield* new ModelManifestSyncError({ detail: "Could not format the model manifest." });
    }
    yield* parseManifest(formatted.code);
    yield* fs.writeFileString(target, formatted.code);
    const added = plans.flatMap((plan) => plan.added);
    yield* Console.log(
      `Updated the model manifest.${added.length > 0 ? ` Added ${added.join(", ")}.` : ""}`,
    );
  }
  for (const note of plans.flatMap((plan) => plan.review)) yield* Console.log(`Review: ${note}`);
});

const command = Command.make("sync-model-manifest", {}, syncModelManifest).pipe(
  Command.withDescription("Update the Claude and Codex models in the model manifest."),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)),
    NodeRuntime.runMain,
  );
}

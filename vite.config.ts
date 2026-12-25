import "vite-plus/test/config";
import { defineConfig } from "vite-plus";
import * as NodeURL from "node:url";
import antiSlop from "ultracite/oxlint/anti-slop";
import { reactDoctorOverrides, reactDoctorSettings } from "./oxlint-react-doctor.ts";
import { cliTestFiles } from "./scripts/lib/cli-test-files.ts";
import { testWorkerLimit } from "./packages/shared/src/testing/workerLimit.ts";
import legacyMockSoupAllowlist from "./oxlint-plugin-supaterm/legacy-mock-soup-allowlist.json" with { type: "json" };

const TEST_EXCLUDE = [
  "**/.supacode/**",
  "**/.supaterm/**",
  "**/node_modules/**",
  "**/dist/**",
  "**/dist-electron/**",
  "**/.{idea,git,cache,output,temp}/**",
];

// Directories whose tests belong to a package's own test config.
const TEST_CONFIG_PACKAGES = [
  "apps/desktop",
  "apps/mobile",
  "apps/server",
  "apps/web",
  "packages/client-runtime",
];

// `vp test run <file>` from the repo root hands each file to its package's
// config. Packages that borrow this config (`--config ../../vite.config.ts`) run
// from their own directory, as CI does, so they keep one plain project.
const isRepoRootTestRun = process.cwd() === import.meta.dirname;

// Setting up every package's project costs 5-20 s; a run that names test files
// only needs the projects that own them.
const ownedTestProjects = await (async () => {
  const files = isRepoRootTestRun ? await cliTestFiles() : undefined;
  if (!files) return undefined;
  return new Set(
    files.map((file) => TEST_CONFIG_PACKAGES.find((dir) => file.startsWith(`${dir}/`)) ?? "root"),
  );
})();
const includesTestProject = (project: string) => ownedTestProjects?.has(project) ?? true;

const RESTRICTED_IMPORT_PATHS = [
  {
    name: "react-native",
    importNames: ["FlatList"],
    message:
      "Use LegendList from @legendapp/list/react-native, with renderScrollComponent={NativeScrollView} in a screen. Pass whatever renderItem reads through extraData: rows only re-render when their item or extraData changes.",
  },
  {
    name: "@supaterm/client-runtime",
    message:
      "Import from an explicit @supaterm/client-runtime/* subpath. The package has no root export.",
  },
  {
    name: "@supaterm/contracts",
    message:
      "Import from an explicit @supaterm/contracts/* subpath. The package has no root export: a barrel loads every schema.",
  },
  {
    name: "@pierre/diffs/react",
    importNames: ["CodeView"],
    message: "Use StyledDiffCodeView so web diff surfaces share styling and virtualized geometry.",
  },
  {
    name: "react-native-screens",
    importNames: ["ScrollViewMarker"],
    message:
      "Use NativeScrollViewMarker or NativeScrollView (src/native/NativeScrollViewMarker.tsx): they carry the header's scroll-edge blur under the Duo's vertical bar.",
  },
  {
    name: "react-native",
    importNames: ["RefreshControl"],
    message:
      "Use RefreshControl from src/components/ui/RefreshControl: Android bottom sheets own the pull at the top, so it steps aside there.",
  },
];

const RESTRICTED_UI_VARIANT_PATTERNS = [
  {
    group: ["**/components/ui/*", "**/ui/*", "./ui/*"],
    importNames: ["buttonVariants", "toggleVariants", "badgeVariants", "selectTriggerVariants"],
    message:
      "Render the components/ui export instead of borrowing its class recipe (render={<Button …/>}, SelectButton, ToggleGroup).",
  },
];

const TYPEAHEAD_PRIMITIVE_MESSAGE =
  "Build text fields and pickers from components/ui (Input, Combobox, Autocomplete, Command); the shared Input accepts the highlighted suggestion on Tab.";

const RESTRICTED_TYPEAHEAD_PRIMITIVE_IMPORTS = [
  ...["input", "combobox", "autocomplete"].map((primitive) => ({
    name: `@base-ui/react/${primitive}`,
    message: TYPEAHEAD_PRIMITIVE_MESSAGE,
  })),
  {
    name: "@base-ui/react",
    importNames: ["Input", "Combobox", "Autocomplete"],
    message: TYPEAHEAD_PRIMITIVE_MESSAGE,
  },
];

const RESTRICTED_PULL_REQUEST_GLYPH_IMPORTS = {
  name: "@supaterm/icons",
  importNames: [
    "GitMergeIcon",
    "GitPullRequestIcon",
    "GitPullRequestClosedIcon",
    "GitPullRequestDraftIcon",
  ],
  message:
    "Pick a glyph by meaning from PullRequestGlyph in apps/web/src/components/pullRequest/pullRequestIcons.tsx so every surface draws the same pull request the same way.",
};

const lintStandalone = process.env.SUPATERM_LINT_STANDALONE === "1";

const EFFECT_RULES = {
  "effecttsgo/abort-controller-in-effect": "error",
  "effecttsgo/acquire-release-disposable": "error",
  "effecttsgo/all-of-map-to-for-each": "error",
  "effecttsgo/any-unknown-in-error-context": "error",
  "effecttsgo/api-stability-leak": "off",
  "effecttsgo/async-function": "off",
  "effecttsgo/catch-all-tag-dispatch-to-catch-tag": "error",
  "effecttsgo/catch-all-to-map-error": "error",
  "effecttsgo/catch-chain-to-first-success-of": "error",
  "effecttsgo/catch-conditional-refail-to-catch-if": "error",
  "effecttsgo/catch-die-to-or-die": "error",
  "effecttsgo/catch-if-tag-to-catch-tag": "error",
  "effecttsgo/catch-refail-to-tap-error": "error",
  "effecttsgo/catch-tag-to-catch-reason": "error",
  "effecttsgo/catch-to-ignore": "error",
  "effecttsgo/catch-to-or-else-succeed": "error",
  "effecttsgo/catch-unfailable-effect": "error",
  "effecttsgo/class-self-mismatch": "error",
  "effecttsgo/crypto-random-uuid": "error",
  "effecttsgo/crypto-random-uuid-in-effect": "error",
  "effecttsgo/deterministic-keys": "error",
  "effecttsgo/duplicate-package": "error",
  "effecttsgo/effect-do-notation": "off",
  "effecttsgo/effect-fn-iife": "error",
  "effecttsgo/effect-fn-implicit-any": "error",
  "effecttsgo/effect-fn-opportunity": "error",
  "effecttsgo/effect-gen-uses-adapter": "error",
  "effecttsgo/effect-in-failure": "error",
  "effecttsgo/effect-in-void-success": "error",
  "effecttsgo/effect-map-flatten": "error",
  "effecttsgo/effect-map-void": "error",
  "effecttsgo/effect-sleep-zero-to-yield-now": "error",
  "effecttsgo/effect-succeed-with-undefined": "error",
  "effecttsgo/effect-succeed-with-void": "error",
  "effecttsgo/effect-try-without-catch": "error",
  "effecttsgo/empty-schema-struct-in-tool": "error",
  "effecttsgo/error-payload-shadows-name": "error",
  "effecttsgo/experimental-api-usage": "off",
  "effecttsgo/extends-native-error": "error",
  "effecttsgo/fail-cause-to-constructor": "error",
  "effecttsgo/flat-map-conditional-to-filter-or-fail": "error",
  "effecttsgo/flat-map-identity-to-flatten": "error",
  "effecttsgo/flat-map-ignored-param-to-and-then": "error",
  "effecttsgo/flat-map-map-to-zip-with": "error",
  "effecttsgo/flat-map-provide-service-to-provide-service-effect": "error",
  "effecttsgo/flat-map-to-map": "error",
  "effecttsgo/flat-map-to-tap": "error",
  "effecttsgo/floating-effect": "error",
  "effecttsgo/floating-effect-in-vitest": "error",
  "effecttsgo/for-loop-push-to-for-each": "error",
  "effecttsgo/generic-effect-services": "error",
  "effecttsgo/global-console": "error",
  "effecttsgo/global-console-in-effect": "error",
  "effecttsgo/global-date": "error",
  "effecttsgo/global-date-in-effect": "error",
  "effecttsgo/global-error-in-effect-catch": "error",
  "effecttsgo/global-error-in-effect-failure": "error",
  "effecttsgo/global-fetch": "error",
  "effecttsgo/global-fetch-in-effect": "error",
  "effecttsgo/global-json": "off",
  "effecttsgo/global-json-in-effect": "error",
  "effecttsgo/global-random": "error",
  "effecttsgo/global-random-in-effect": "error",
  "effecttsgo/global-timers": "error",
  "effecttsgo/global-timers-in-effect": "error",
  "effecttsgo/instance-of-schema": "error",
  "effecttsgo/layer-merge-all-with-dependencies": "error",
  "effecttsgo/lazy-effect": "off",
  "effecttsgo/lazy-promise-in-effect-sync": "error",
  "effecttsgo/leaking-requirements": "error",
  "effecttsgo/manual-metric-tap-to-track": "error",
  "effecttsgo/map-const-to-as": "error",
  "effecttsgo/map-map-error-to-map-both": "off",
  "effecttsgo/map-some-catch-no-such-element": "error",
  "effecttsgo/map-some-to-as-some": "error",
  "effecttsgo/match-boolean-to-is-success": "error",
  "effecttsgo/match-effect-to-map-both": "error",
  "effecttsgo/match-effect-to-match": "error",
  "effecttsgo/match-to-result-or-option": "error",
  "effecttsgo/missed-pipeable-opportunity": "off",
  "effecttsgo/missing-concurrency-option": "off",
  "effecttsgo/missing-effect-context": "error",
  "effecttsgo/missing-effect-error": "error",
  "effecttsgo/missing-effect-service-dependency": "error",
  "effecttsgo/missing-layer-context": "error",
  "effecttsgo/missing-pipeable-signature": "off",
  "effecttsgo/missing-return-yield-star": "error",
  "effecttsgo/missing-star-in-yield-effect-gen": "error",
  "effecttsgo/multiple-catch-tag": "error",
  "effecttsgo/multiple-effect-provide": "error",
  "effecttsgo/nested-effect-gen-yield": "error",
  "effecttsgo/new-promise": "off",
  "effecttsgo/new-schema-class": "off",
  "effecttsgo/no-static-layer-on-service": "off",
  "effecttsgo/node-builtin-import": "error",
  "effecttsgo/non-object-effect-service-type": "error",
  "effecttsgo/obsolete-match-import": "error",
  "effecttsgo/obsolete-schema-import": "error",
  "effecttsgo/on-exit-failure-to-on-error": "error",
  "effecttsgo/option-match-to-from-option": "error",
  "effecttsgo/outdated-api": "error",
  "effecttsgo/overridden-schema-constructor": "error",
  "effecttsgo/prefer-barrel-import": "off",
  "effecttsgo/prefer-effect-array": "off",
  "effecttsgo/prefer-effect-number": "off",
  "effecttsgo/prefer-effect-record": "off",
  "effecttsgo/prefer-effect-string": "off",
  "effecttsgo/prefer-namespace-import": "error",
  "effecttsgo/prefer-schema-over-json": "off",
  "effecttsgo/prefer-schema-tagged-error": "error",
  "effecttsgo/prefer-schema-type-property": "error",
  "effecttsgo/prefer-succeed-some-or-none": "error",
  "effecttsgo/prefer-typed-schema-decoder": "error",
  "effecttsgo/prefer-unsafe-constructor": "error",
  "effecttsgo/process-env": "off",
  "effecttsgo/process-env-in-effect": "error",
  "effecttsgo/promise-all-in-effect": "error",
  "effecttsgo/promise-in-effect-success": "error",
  "effecttsgo/promise-race-in-effect": "error",
  "effecttsgo/provide-layer-succeed-to-provide-service": "error",
  "effecttsgo/provide-merge-all-to-array": "off",
  "effecttsgo/race-first-with-sleep-to-timeout": "error",
  "effecttsgo/redundant-map-error": "error",
  "effecttsgo/redundant-or-die": "error",
  "effecttsgo/redundant-schema-tag-identifier": "error",
  "effecttsgo/result-match-to-from-result": "error",
  "effecttsgo/return-effect-in-gen": "off",
  "effecttsgo/run-effect-inside-effect": "error",
  "effecttsgo/run-of-exit-to-run-exit": "error",
  "effecttsgo/schema-class-missing-brand": "off",
  "effecttsgo/schema-class-object-literal": "error",
  "effecttsgo/schema-literal-non-finite": "error",
  "effecttsgo/schema-number": "off",
  "effecttsgo/schema-opaque-instance-member": "error",
  "effecttsgo/schema-struct-with-tag": "error",
  "effecttsgo/schema-sync": "off",
  "effecttsgo/schema-sync-in-effect": "error",
  "effecttsgo/schema-union-of-literals": "off",
  "effecttsgo/scope-in-layer-effect": "error",
  "effecttsgo/service-not-as-class": "off",
  "effecttsgo/sql-tagged-row-type-to-sql-schema": "off",
  "effecttsgo/strict-boolean-expressions": "off",
  "effecttsgo/strict-effect-provide": "off",
  "effecttsgo/suspend-fail-to-fail-sync": "error",
  "effecttsgo/sync-to-succeed": "error",
  "effecttsgo/timeout-catch-tag-to-timeout-or-else": "error",
  "effecttsgo/try-catch-in-effect-gen": "error",
  "effecttsgo/type-union-to-schema-union": "off",
  "effecttsgo/unknown-in-effect-catch": "error",
  "effecttsgo/unnecessary-arrow-block": "off",
  "effecttsgo/unnecessary-effect-gen": "error",
  "effecttsgo/unnecessary-fail-yieldable-error": "error",
  "effecttsgo/unnecessary-pipe": "error",
  "effecttsgo/unnecessary-pipe-chain": "error",
  "effecttsgo/unnecessary-typeof-type": "error",
  "effecttsgo/unsafe-effect-type-assertion": "error",
  "effecttsgo/unstable-api-usage": "off",
  "effecttsgo/yield-in-call-argument": "off",
} as const;

export const lintIgnorePatterns = [
  ".repos",
  ".repos/**",
  "infra/task-cache/vendor/**",
  "dist",
  "dist-electron",
  "node_modules",
  "pnpm-lock.yaml",
  "*.tsbuildinfo",
  "**/routeTree.gen.ts",
  "**/*.graphql.ts",
  "packages/source-control-github/schema/**",
  "apps/server/schema/**",
  "apps/mobile/android/**",
  "apps/mobile/ios/**",
  "apps/mobile/uniwind-types.d.ts",
  // These re-export nitrogen output, which exists only after a native prepare.
  "apps/mobile-nitro/Modules/**/*.nitro.ts",
];

// Registered always so a disable comment for intentional English counts as used.
// `vp run i18n:untranslated` runs it alone through vite.i18n-audit.config.ts.
export const untranslatedCopy = {
  files: [
    "apps/web/src/**",
    "apps/mobile/src/**",
    "apps/mobile-nitro/src/**",
    "packages/client-runtime/src/**",
  ],
  excludeFiles: [
    "**/*.{test,spec,story,bench}.{ts,tsx}",
    "**/{test,testkit,testing,fixtures}/**",
    "**/*.test-fixtures.ts",
    "**/{test-fixtures,*TestFixtures}.ts",
    "apps/mobile/src/features/development/**",
    "packages/client-runtime/src/rpc/**",
  ],
  rules: { "supaterm/no-untranslated-copy": "error" as const },
};

export default defineConfig({
  resolve: {
    alias: {
      "~": NodeURL.fileURLToPath(new URL("./apps/web/src", import.meta.url)),
    },
  },
  test: {
    ...testWorkerLimit(),
    environment: "node",
    include: ["**/*.{test,spec,story}.?(c|m)[jt]s?(x)"],
    exclude: TEST_EXCLUDE,
    hookTimeout: 60_000,
    testTimeout: 60_000,
    allowOnly: !process.env.CI,
    // Flaky tests are fixed, not retried.
    retry: 0,
    fakeTimers: {
      toFake: [
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "setImmediate",
        "clearImmediate",
        "Date",
        "performance",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "requestIdleCallback",
        "cancelIdleCallback",
      ],
    },
    setupFiles: [
      NodeURL.fileURLToPath(
        new URL("./packages/shared/src/testing/longTempDir.ts", import.meta.url),
      ),
      NodeURL.fileURLToPath(
        new URL("./packages/shared/src/testing/providerEnv.ts", import.meta.url),
      ),
      NodeURL.fileURLToPath(new URL("./packages/shared/src/testing/gitEnv.ts", import.meta.url)),
      NodeURL.fileURLToPath(new URL("./packages/shared/src/testing/i18n.ts", import.meta.url)),
    ],
    ...(isRepoRootTestRun
      ? {
          projects: [
            ...TEST_CONFIG_PACKAGES.filter(includesTestProject),
            ...(includesTestProject("root")
              ? [
                  {
                    extends: true,
                    test: {
                      name: "root",
                      exclude: [...TEST_EXCLUDE, ...TEST_CONFIG_PACKAGES.map((dir) => `${dir}/**`)],
                    },
                  },
                ]
              : []),
          ],
        }
      : {}),
  },
  fmt: {
    ignorePatterns: [
      "dist",
      "dist-electron",
      "node_modules",
      "pnpm-lock.yaml",
      "*.tsbuildinfo",
      ".mise/locks/**",
      "**/routeTree.gen.ts",
      "**/*.graphql.ts",
      "**/*.astro",
      "packages/source-control-github/schema/**",
      "apps/server/schema/**",
      "apps/mobile/android/**",
      "apps/mobile/ios/**",
      "apps/mobile/uniwind-types.d.ts",
      // Vendored and generated C.
      "apps/mobile/modules/supaterm-highlights/Vendor/**",
      "apps/mobile/modules/supaterm-highlights/cpp/generated/**",
      "apps/mobile/modules/supaterm-highlights/nitrogen/generated/**",
      "*.icon/**",
    ],
    sortPackageJson: {},
    overrides: [
      {
        files: [".devcontainer/devcontainer.json"],
        options: {
          trailingComma: "none",
        },
      },
      {
        // Short messages on one line. Collapsing also undoes the indentation `gt generate` writes.
        files: ["apps/*/src/i18n/translations/*.json"],
        options: {
          printWidth: 320,
          objectWrap: "collapse",
        },
      },
    ],
  },
  lint: {
    extends: [antiSlop],
    ignorePatterns: [
      ...(lintStandalone ? [] : ["apps/docs/**", "apps/infra/**"]),
      "dist",
      "dist-electron",
      "node_modules",
      "pnpm-lock.yaml",
      "*.tsbuildinfo",
      "**/routeTree.gen.ts",
      "**/*.graphql.ts",
      "packages/source-control-github/schema/**",
      "apps/server/schema/**",
      "apps/mobile/android/**",
      "apps/mobile/ios/**",
      "apps/mobile/uniwind-types.d.ts",
    ],
    plugins: ["eslint", "oxc", "react", "unicorn", "typescript", "effecttsgo" as never],
    jsPlugins: [
      "./oxlint-plugin-supaterm/index.ts",
      "./oxlint-plugin-supaterm/array-guardrails.ts",
      "./oxlint-plugin-supaterm/test-waits.ts",
      "@shadcn/lint",
      "oxlint-plugin-react-doctor",
    ],
    settings: {
      shadcn: { ui: "~/components/ui" },
      "react-doctor": reactDoctorSettings,
    },
    categories: {
      correctness: "error",
      suspicious: "error",
      perf: "error",
    },
    rules: {
      "anti-slop/no-chained-type-assertions": "off",
      "anti-slop/no-conditional-empty-object-spread": "off",
      "anti-slop/no-known-value-widening": "off",
      "anti-slop/no-object-parameters": "off",
      "anti-slop/no-reflect-get": "off",
      "anti-slop/no-runtime-typeof": "off",
      "anti-slop/no-shape-in-symbol-names": "off",
      "anti-slop/no-unknown-parameters": "off",
      "anti-slop/no-unknown-returns": "off",
      "anti-slop/no-unsafe-dictionary-type": "off",
      "anti-slop/require-safety-comment-for-type-assertion": "off",
      "array-guardrails/no-array-filter-map": "error",
      "array-guardrails/no-reduce-accumulator-copy": "error",
      "oxc/no-accumulating-spread": "error",
      "eslint/no-extend-native": "off",
      "eslint/no-misleading-character-class": "off",
      "eslint/no-unmodified-loop-condition": "off",
      "oxc/no-this-in-exported-function": "off",
      "react/preserve-manual-memoization": "off",
      "typescript/no-generated-empty-object-type": "off",
      "eslint/no-control-regex": "off",
      "typescript/no-this-alias": "off",
      "unicorn/prefer-add-event-listener": "off",
      "unicorn/prefer-string-starts-ends-with": "off",
      "unicorn/prefer-set-has": "off",
      "unicorn/prefer-array-find": "off",
      "unicorn/no-new-array": "off",
      "unicorn/no-array-reverse": "off",
      "react/no-object-type-as-default-prop": "off",
      "react/jsx-no-constructed-context-values": "off",
      "react/memo-dependencies": "error",
      "react/purity": "error",
      "react/refs": "error",
      "react/exhaustive-effect-dependencies": "error",
      "react/set-state-in-effect": "error",
      "react/immutability": "error",
      "react/no-array-index-key": "error",
      "react/no-unstable-nested-components": "error",
      "react/static-components": "error",
      "react/capitalized-calls": "error",
      "typescript/no-extraneous-class": "error",
      "eslint/no-empty-pattern": "error",
      "eslint/no-new": "error",
      "unicorn/no-useless-spread": "error",
      "eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "eslint/no-unsafe-optional-chaining": "error",
      "eslint/no-unneeded-ternary": "error",
      "unicorn/no-useless-fallback-in-spread": "error",
      "unicorn/require-module-specifiers": "error",
      "unicorn/no-array-sort": "off",
      "unicorn/consistent-function-scoping": "off",
      "oxc/no-map-spread": "off",
      "react-in-jsx-scope": "off",
      "react-hooks/exhaustive-deps": "off",
      "eslint/no-shadow": "off",
      "eslint/no-await-in-loop": "off",
      "eslint/no-underscore-dangle": "off",
      "typescript/consistent-return": "off",
      "typescript/no-base-to-string": "off",
      "typescript/no-duplicate-type-constituents": "off",
      "typescript/no-floating-promises": "off",
      "typescript/no-implied-eval": "off",
      "typescript/no-meaningless-void-operator": "off",
      "typescript/no-misused-spread": "off",
      "typescript/no-unsafe-class-instance-assignment": "off",
      "typescript/no-redundant-type-constituents": "off",
      "typescript/no-unnecessary-boolean-literal-compare": "off",
      "typescript/no-unnecessary-type-conversion": "off",
      "typescript/no-unnecessary-type-arguments": "off",
      "typescript/no-unnecessary-type-assertion": "off",
      "typescript/no-unnecessary-type-parameters": "off",
      "typescript/no-unsafe-type-assertion": "off",
      "typescript/await-thenable": "off",
      "typescript/require-array-sort-compare": "off",
      "typescript/restrict-template-expressions": "off",
      "typescript/unbound-method": "off",
      "eslint/no-restricted-imports": [
        "error",
        { paths: [...RESTRICTED_IMPORT_PATHS, RESTRICTED_PULL_REQUEST_GLYPH_IMPORTS] },
      ],
      ...EFFECT_RULES,
      "supaterm/no-global-process-runtime": "error",
      "supaterm/no-inline-schema-compile": "error",
      "supaterm/no-low-value-comments": "error",
      "supaterm/no-manual-effect-runtime-in-tests": "error",
      "supaterm/no-native-title-tooltip": "error",
      // Test files only (the rule checks the filename).
      "supaterm/no-polling-loop-in-tests": "error",
      "supaterm/no-layout-command-approval-writes": "error",
      "supaterm/no-raw-mcp-registration": "error",
      "supaterm/no-real-time-wait-in-tests": "error",
      "supaterm/no-test-in-loop": "error",
      "supaterm/no-test-timeout-or-retry": "error",
      "supaterm/no-rpc-permission-bypass": ["error", { allowRawClientAccess: true }],
      "supaterm/no-unbounded-retry": "error",
      "supaterm/no-unscoped-has": "error",
      "supaterm/no-wall-clock-in-tests": "error",
      "supaterm/namespace-node-imports": "error",
      "supaterm/prefer-catch-tags": "error",
      "supaterm/prefer-effect-fn": "error",
      "supaterm/prefer-redacted-config": "error",
      "supaterm/require-centered-scroll-gutter": "error",
      "supaterm/require-error-cause": "error",
      "supaterm/require-suppression-reason": "error",
    },
    overrides: [
      {
        files: [
          "**/*.{test,spec,story,test-d,spec-d}.{ts,tsx,js,jsx}",
          "**/__tests__/**/*.{ts,tsx,js,jsx}",
        ],
        plugins: ["vitest"],
        rules: {
          "test-waits/no-long-waits": "error",
          "vitest/expect-expect": "off",
          "vitest/no-conditional-expect": "off",
          "vitest/no-conditional-tests": "error",
          "vitest/no-disabled-tests": "error",
          "vitest/no-duplicate-hooks": "error",
          "vitest/no-focused-tests": "error",
          "vitest/no-identical-title": "error",
          "vitest/no-standalone-expect": "off",
          "vitest/no-test-return-statement": "error",
          "vitest/require-mock-type-parameters": "off",
          "vitest/require-to-throw-message": "off",
          "vitest/valid-expect": "off",
        },
      },
      {
        files: ["**/*.live.test.ts"],
        rules: { "test-waits/no-long-waits": "off" },
      },
      {
        files: [
          "**/*.{test,spec,story,testkit}.{ts,tsx}",
          "**/{test,tests,testkit,testing,fixtures}/**",
          "packages/provider-testing/**",
        ],
        rules: { "supaterm/prefer-effect-fn": "off" },
      },
      {
        files: [
          "**/*.{test,spec,testkit}.{ts,tsx}",
          "**/{test,tests,testkit,testing,fixtures}/**",
          "packages/provider-testing/**",
        ],
        rules: { "effecttsgo/effect-fn-opportunity": "off" },
      },
      {
        files: ["**/*.test.{ts,tsx}"],
        rules: { "effecttsgo/global-json-in-effect": "off" },
      },
      {
        files: ["**/*.{js,cjs,mjs,jsx}", "apps/marketing/**", "apps/docs/**", "apps/infra/**"],
        rules: Object.fromEntries(Object.keys(EFFECT_RULES).map((rule) => [rule, "off" as const])),
      },
      {
        files: ["apps/web/**", "apps/mobile/**", "packages/terminal-ghostty/**"],
        rules: {
          "effecttsgo/global-console": "off",
          "effecttsgo/global-date": "off",
          "effecttsgo/global-fetch": "off",
          "effecttsgo/global-random": "off",
          "effecttsgo/global-timers": "off",
        },
      },
      {
        files: [
          "apps/mobile/scripts/*.{ts,mts}",
          "apps/mobile/fingerprint.config.js",
          "apps/mobile/modules/*/android/jvm/fixtures/*.ts",
          "apps/mobile/**/*.test.{ts,tsx}",
          "apps/mobile/**/*.test-support.ts",
        ],
        rules: { "effecttsgo/node-builtin-import": "off" },
      },
      {
        files: [
          "**/*.{test,spec,story,testkit}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}",
          "apps/server/testkit/**/*.{ts,tsx}",
          "packages/client-runtime/testkit/**/*.{ts,tsx}",
        ],
        excludeFiles: legacyMockSoupAllowlist,
        rules: { "supaterm/no-mock-soup-in-tests": "error" },
      },
      {
        files: ["apps/web/src/**", "apps/mobile/src/**", "apps/desktop/src/**"],
        // Users still pick their own project icon from the full project icon set.
        excludeFiles: ["apps/web/src/projectIconOptions.ts"],
        rules: { "supaterm/no-sparkles-icon": "error" },
      },
      {
        files: ["apps/web/**/*.test.{ts,tsx}"],
        rules: { "supaterm/require-disposable-render": "error" },
      },
      {
        files: ["apps/web/src/**/*.browser.test.{ts,tsx}"],
        rules: { "supaterm/no-frame-waits-in-browser-tests": "error" },
      },
      {
        files: ["apps/**/src/**", "packages/**/src/**"],
        rules: { "supaterm/no-dom-test-environment": "error" },
      },
      {
        files: ["packages/client-runtime/src/state/**", "apps/{web,mobile,desktop}/src/**"],
        rules: { "supaterm/no-rpc-permission-bypass": ["error", { allowRawClientAccess: false }] },
      },
      {
        files: [
          "packages/client-runtime/src/state/runtime.ts",
          "packages/client-runtime/src/state/vcsAction.ts",
        ],
        rules: {
          "supaterm/no-rpc-permission-bypass": [
            "error",
            { allowGuardInstallation: true, allowRawClientAccess: false },
          ],
        },
      },
      {
        files: [
          "apps/web/src/components/settings/AuthorizedClientsSettings.tsx",
          "apps/mobile/src/features/updates/app-updates.ts",
          "apps/web/src/components/device/DevicePhoneViewport.tsx",
          "apps/web/src/components/device/DeviceDuoViewport.tsx",
        ],
        rules: { "supaterm/no-rpc-permission-bypass": ["error", { allowRawClientAccess: true }] },
      },
      {
        files: ["packages/client-runtime/src/connection/outdatedHostUpdate.ts"],
        rules: { "supaterm/no-rpc-permission-bypass": "off" },
      },
      {
        files: [
          "packages/client-runtime/src/rpc/**",
          "**/*.{test,spec,story}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}",
        ],
        rules: { "supaterm/no-rpc-permission-bypass": "off" },
      },
      {
        files: ["packages/shared/src/HostProcess.ts"],
        rules: { "supaterm/no-global-process-runtime": "off" },
      },
      {
        // The `supaterm` npm launcher is published as plain, dependency-free Node.
        files: ["scripts/npm-launcher/**"],
        rules: {
          "supaterm/no-global-process-runtime": "off",
          "supaterm/namespace-node-imports": "off",
        },
      },
      {
        files: ["apps/server/src/mcp/McpHttpServer.ts"],
        rules: { "supaterm/no-raw-mcp-registration": "off" },
      },
      {
        files: [
          "apps/server/src/ws.ts",
          "apps/server/src/server.ts",
          "apps/server/src/ws.test.ts",
          "apps/server/src/workspace/TaskFolders.testkit.ts",
          "apps/server/src/project/ProjectSetupScriptRunner.test.ts",
        ],
        rules: { "supaterm/no-layout-command-approval-writes": "off" },
      },
      {
        files: ["apps/web/src/**"],
        excludeFiles: ["apps/web/src/components/ui/**"],
        rules: {
          "eslint/no-restricted-imports": [
            "error",
            {
              paths: [
                ...RESTRICTED_IMPORT_PATHS,
                RESTRICTED_PULL_REQUEST_GLYPH_IMPORTS,
                ...RESTRICTED_TYPEAHEAD_PRIMITIVE_IMPORTS,
              ],
              patterns: RESTRICTED_UI_VARIANT_PATTERNS,
            },
          ],
        },
      },
      {
        files: ["apps/web/src/components/pullRequest/pullRequestIcons.tsx"],
        rules: { "eslint/no-restricted-imports": ["error", { paths: RESTRICTED_IMPORT_PATHS }] },
      },
      {
        // The server and every client load a forge's shared definition, so a UI runtime
        // imported there would break the server; client-only forge code goes in `src/client/`.
        files: ["packages/source-control-*/src/shared/**"],
        rules: {
          "eslint/no-restricted-imports": [
            "error",
            {
              paths: [...RESTRICTED_IMPORT_PATHS, RESTRICTED_PULL_REQUEST_GLYPH_IMPORTS],
              patterns: [
                {
                  group: [
                    "react",
                    "react/*",
                    "react-*",
                    "expo",
                    "expo-*",
                    "lucide-react",
                    "@supaterm/client-runtime",
                    "@supaterm/client-runtime/*",
                    "../client/*",
                    "../server/*",
                    "../../client/*",
                    "../../server/*",
                    "../../../client/*",
                    "../../../server/*",
                    "@supaterm/source-control-*/client/*",
                    "@supaterm/source-control-*/server/*",
                  ],
                  message:
                    "Shared forge definitions load on the server and every client; keep UI and server code out.",
                },
              ],
            },
          ],
        },
      },
      {
        files: ["apps/server/src/**", "packages/source-control-*/src/server/**"],
        rules: {
          "eslint/no-restricted-imports": [
            "error",
            {
              paths: [...RESTRICTED_IMPORT_PATHS, RESTRICTED_PULL_REQUEST_GLYPH_IMPORTS],
              patterns: [
                {
                  group: [
                    "@supaterm/source-control-*/client/*",
                    "../client/*",
                    "../../client/*",
                    "../../../client/*",
                  ],
                  message:
                    "A forge's client entry is UI-only; the server reads its `shared/definition`.",
                },
                {
                  group: ["@supaterm/shared/*Copy"],
                  message:
                    "The server stays English without gt-i18n; import the non-Copy sibling from @supaterm/shared.",
                },
              ],
            },
          ],
        },
      },
      {
        files: ["apps/mobile/src/**"],
        rules: {
          "supaterm/no-mobile-uniwind-theme-escape-hatches": "error",
          "supaterm/require-registered-list-scroll": "error",
        },
      },
      {
        files: ["apps/mobile/src/**"],
        excludeFiles: [
          "apps/mobile/src/components/ui/AppSymbol.tsx",
          "apps/mobile/src/components/ui/AppSymbol.android.tsx",
          "apps/mobile/src/features/pull-requests/pullRequestGlyphs.ts",
        ],
        rules: { "supaterm/no-mobile-pull-request-glyph-literals": "error" },
      },
      {
        files: ["apps/mobile/src/**"],
        excludeFiles: ["**/*.test.{ts,tsx}"],
        rules: { "supaterm/no-ambiguous-detail-navigation": "error" },
      },
      {
        // React commits state set in a raw ResizeObserver callback after the paint, so derived
        // layout lands a frame late. observeResize flushes every observed resize in one render.
        files: ["apps/web/src/**"],
        excludeFiles: [
          "apps/web/src/lib/observeResize.ts",
          "**/*.{test,spec,story}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}",
        ],
        rules: { "supaterm/no-raw-resize-observer": "error" },
      },
      {
        files: ["apps/web/src/**"],
        rules: { "shadcn/no-unknown-classes": "error" },
      },
      {
        files: ["apps/web/src/**"],
        rules: { "supaterm/no-outset-state-indicators": "error" },
      },
      {
        files: ["apps/web/src/**"],
        rules: { "supaterm/max-settings-description-length": "error" },
      },
      {
        files: ["apps/*/src/**", "packages/*/src/**"],
        excludeFiles: [
          "**/*.{test,spec,story}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}",
          "**/testkit/**",
          "**/_generated/**",
        ],
        rules: { "supaterm/no-em-dash-copy": "error" },
      },
      {
        files: ["apps/web/src/**"],
        rules: { "shadcn/no-raw-colors": "error" },
      },
      // Registered always so a disable comment for intentional English counts as used.
      // `vp run i18n:untranslated` counts what it flags.
      {
        files: ["apps/web/src/**", "apps/mobile/src/**", "packages/client-runtime/src/**"],
        excludeFiles: [
          "**/*.{test,spec,story,bench}.{ts,tsx}",
          "**/{test,testkit,testing,fixtures}/**",
          "**/*.test-fixtures.ts",
          "**/{test-fixtures,*TestFixtures}.ts",
          "apps/mobile/src/features/development/**",
          "packages/client-runtime/src/rpc/**",
        ],
        rules: { "supaterm/no-untranslated-copy": "error" },
      },
      {
        // Third-party marks (brand logos, the macOS permission panes, Codex's Computer Use
        // mark) must keep their exact colors, so the files that hold them are exempt.
        files: ["apps/web/src/components/Icons.tsx", "apps/web/src/components/JetBrainsIcons.tsx"],
        rules: { "shadcn/no-raw-colors": "off" },
      },
      {
        files: ["apps/web/src/**"],
        excludeFiles: ["apps/web/src/components/ui/**"],
        rules: {
          "shadcn/require-static-classes": "error",
          "shadcn/no-arbitrary-values": [
            "error",
            {
              allow: [
                "layout",
                "transition",
                "rounded-[inherit]",
                "gap-[0.33em]",
                "px-[0.5em]",
                "rounded-[0.5em]",
                "text-[0.86em]",
                "rounded-[25%]",
                "text-[length:80cqh]",
                "bg-[Highlight]",
                "fill-[#26251E]",
                "fill-[#EDECEC]",
                "fill-[#0F0F0F]",
                "fill-[#F5F5F5]",
                "fill-[#d97757]",
                "text-[#d97757]",
              ],
            },
          ],
          "shadcn/no-restyle": [
            "error",
            {
              allow: ["layout"],
              contracts: [
                {
                  // CollapsibleTrigger is a bare button with no styled counterpart
                  // (a disclosure row is not a Button), so its className is the API.
                  // Every other trigger has one: style them with render={<Button …/>}.
                  pattern: "^CollapsibleTrigger$",
                  allow: ["layout", "color", "typography", "spacing", "shape", "effects", "motion"],
                },
              ],
            },
          ],
        },
      },
      {
        // Every web file must compile under the React Compiler. Its bailout rules are errors here,
        // and manual memoization is redundant. No built-in oxlint rule bans useMemo/useCallback,
        // hence supaterm/no-manual-memo.
        files: ["apps/web/src/**/*.{ts,tsx}"],
        rules: {
          "react/exhaustive-effect-dependencies": "error",
          "react/globals": "error",
          "react/hooks": "error",
          "react/immutability": "error",
          // The compiler memoizes context values; this rule would ask for useMemo.
          "react/jsx-no-constructed-context-values": "off",
          "react/memo-dependencies": "error",
          "react/preserve-manual-memoization": "error",
          // Render-time clock reads use @supaterm/client-runtime/clock or state seeded with the
          // time; any other read carries a suppression that says why. oxlint also flags time reads
          // inside event handlers (oxc#27309); those suppressions cite it.
          "react/purity": "error",
          "react/refs": "error",
          "react/set-state-in-effect": "error",
          "react/set-state-in-render": "error",
          "react/static-components": "error",
          "react/unsupported-syntax": "error",
          "supaterm/no-manual-memo": "error",
        },
      },
      {
        // Shared client code must not call APIs missing from Hermes. Our ESNext
        // TypeScript target accepts them even when they would crash mobile at launch.
        // Tests run on Node and are exempt.
        files: [
          "apps/mobile/src/**",
          "packages/client-runtime/src/**",
          "packages/contracts/src/**",
          "packages/shared/src/**",
        ],
        excludeFiles: ["**/*.{test,story}.{ts,tsx}"],
        rules: { "supaterm/no-hermes-unsupported-apis": "error" },
      },
      {
        // Mobile is ratcheting toward full React Compiler coverage
        // (apps/mobile/src/reactCompilerCoverage.test.ts). Directives would hide bailouts from it;
        // the manual memo hooks go once the allowlist there is empty.
        files: ["apps/mobile/src/**/*.{ts,tsx}"],
        rules: { "supaterm/no-manual-memo": ["error", { allowMemoHooks: true }] },
      },
      {
        files: ["apps/web/src/**", "apps/mobile/src/**", "packages/*/src/**"],
        rules: { "supaterm/no-unreasoned-state-sync": "error" },
      },
      {
        files: ["apps/web/src/**/*.{ts,tsx}", "apps/mobile/src/**/*.{ts,tsx}"],
        excludeFiles: ["**/*.{test,story}.{ts,tsx}"],
        rules: { "supaterm/no-hookless-use-function": "error" },
      },
      {
        files: [
          "apps/mobile/src/features/archive/ArchivedThreadsScreen.tsx",
          "apps/mobile/src/features/connection/ConnectionsNewRouteScreen.tsx",
          "apps/mobile/src/features/diagrams/MermaidDiagramScreen.tsx",
          "apps/mobile/src/features/files/FileMarkdownPreview.tsx",
          "apps/mobile/src/features/files/SourceFileSurface.tsx",
          "apps/mobile/src/features/files/AttachmentFileScreen.tsx",
          "apps/mobile/src/features/files/ThreadFilesRouteScreen.tsx",
          "apps/mobile/src/features/files/thread-file-navigator-pane.tsx",
          "apps/mobile/src/features/layout/nested-stacks.tsx",
          "apps/mobile/src/features/review/ReviewSheet.tsx",
          "apps/mobile/src/features/review/useNativeReviewDiffBridge.ts",
          "apps/mobile/src/features/settings/SettingsEnvironmentsRouteScreen.tsx",
          "apps/mobile/src/features/threads/ThreadComposer.tsx",
          "apps/mobile/src/components/ComposerSurface.tsx",
          "apps/mobile/src/features/threads/ThreadFeed.tsx",
          "apps/mobile/src/features/threads/ThreadQueueControl.tsx",
          "apps/mobile/src/features/review/ReviewCommentCard.tsx",
          "apps/mobile/src/features/threads/thread-list-items.tsx",
          "apps/mobile/src/components/ui/SecretTextInput.android.tsx",
          "apps/mobile/src/lib/useMobileNavigationTheme.ts",
          "apps/mobile/src/native/SupatermComposerEditor.ios.tsx",
          "apps/mobile/src/native/SupatermComposerEditor.native.tsx",
          "apps/mobile/src/native/SelectableMarkdownText.tsx",
          "apps/mobile/src/native/NativeMermaidSvg.tsx",
          "apps/mobile/src/native/useEnrichedLinkVariants.ts",
        ],
        rules: {
          "supaterm/no-mobile-uniwind-theme-escape-hatches": ["error", { allowUniwindTheme: true }],
        },
      },
      {
        files: [
          "apps/web/src/**",
          "apps/mobile/src/**",
          "packages/client-runtime/src/**",
          "packages/icons/src/**",
        ],
        excludeFiles: ["**/*.{test,spec,story}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}"],
        plugins: ["jsx-a11y"],
        rules: {
          "react/button-has-type": "error",
          "react/checked-requires-onchange-or-readonly": "error",
          "react/jsx-no-target-blank": "error",
          // oxlint files this under pedantic, so the categories above leave it off.
          "react/rules-of-hooks": "error",
          // These still report in this code. Delete a line once its hits are fixed.
          "jsx-a11y/alt-text": "off",
          "jsx-a11y/anchor-has-content": "off",
          "jsx-a11y/click-events-have-key-events": "off",
          "jsx-a11y/heading-has-content": "off",
          "jsx-a11y/interactive-supports-focus": "off",
          "jsx-a11y/label-has-associated-control": "off",
          "jsx-a11y/media-has-caption": "off",
          "jsx-a11y/no-autofocus": "off",
          "jsx-a11y/no-noninteractive-element-interactions": "off",
          "jsx-a11y/no-noninteractive-tabindex": "off",
          "jsx-a11y/no-redundant-roles": "off",
          "jsx-a11y/no-static-element-interactions": "off",
          "jsx-a11y/role-has-required-aria-props": "off",
          "jsx-a11y/role-supports-aria-props": "off",
          // Outside the plugin's own recommended set.
          "jsx-a11y/control-has-associated-label": "off",
          "jsx-a11y/prefer-tag-over-role": "off",
        },
      },
      ...reactDoctorOverrides,
    ],
    options: {
      denyWarnings: true,
      reportUnusedDisableDirectives: "error",
      typeAware: !lintStandalone,
      typeCheck: !lintStandalone,
    },
  },
});

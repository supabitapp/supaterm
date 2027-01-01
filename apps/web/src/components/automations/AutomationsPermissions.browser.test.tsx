import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import {
  EnvironmentId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
} from "@supaterm/contracts/baseSchemas";
import { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ScheduledTask } from "@supaterm/contracts/scheduledTask";
import { DEFAULT_SERVER_SETTINGS } from "@supaterm/contracts/settings";
import { type ReactNode } from "react";
import { act, render as renderUi, type Screen } from "../../../test/render";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

const state = vi.hoisted(() => ({
  environments: [] as Array<Record<string, unknown>>,
  projects: [] as Array<Record<string, unknown>>,
  hiddenModels: [] as string[],
  permissions: new Set<string>(),
  tasks: new Map<string, ScheduledTask[]>(),
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
  upsert: vi.fn(),
  toggle: vi.fn(),
  run: vi.fn(),
  remove: vi.fn(),
}));

vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  getRouteApi: (() => ({
    useSearch: () => state.search,
    useNavigate: () => state.navigate,
  })) as never,
  useNavigate: (() => state.navigate) as never,
}));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({ environments: state.environments })) as never,
  usePrimaryEnvironmentId: (() => state.environments[0]?.environmentId ?? null) as never,
  useEnvironment: ((environmentId: string) =>
    state.environments.find((environment) => environment.environmentId === environmentId) ??
    null) as never,
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  usePreparedConnection: (() => ({
    _tag: "Some",
    value: { httpBaseUrl: "https://example.test/", connectionMethod: "direct" },
  })) as never,
  useEnvironmentScope: ((environmentId: string | null, scope: string) =>
    scope === AuthOrchestrationOperateScope &&
    environmentId !== null &&
    state.permissions.has(environmentId)) as never,
  readEnvironmentScope: ((environmentId: string, scope: string) =>
    scope === AuthOrchestrationOperateScope && state.permissions.has(environmentId)) as never,
  useEnvironmentsWithScope: ((environments: Array<{ environmentId: string }>, scope: string) =>
    new Set(
      environments.flatMap(({ environmentId }) =>
        scope === AuthOrchestrationOperateScope && state.permissions.has(environmentId)
          ? [environmentId]
          : [],
      ),
    )) as never,
}));
vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: (() => state.projects) as never,
  useQuietThreadShellSelector: ((_ref: unknown, select: (shell: null) => unknown) =>
    select(null)) as never,
  useThreadModelSelection: (ref) =>
    threadFamilyRead.threads.find((thread) => thread.id === ref?.threadId)?.modelSelection ?? null,
  useDestinationThreadShells: (() => [
    {
      id: ThreadId.make("another-thread"),
      title: "Release notes",
      projectId: primaryProjectId,
      environmentId: primaryId,
      archivedAt: null,
      lineage: { kind: "root" },
    },
  ]) as never,
}));
vi.mock(import("../../state/threads"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    threadFamilies: { ...actual.threadFamilies, familyAtom: (() => threadFamilyRead) as never },
  };
});
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((query: { environmentId: string } | typeof threadFamilyRead | null) => ({
    data:
      query === null || query === threadFamilyRead
        ? query
        : { tasks: state.tasks.get((query as { environmentId: string }).environmentId) ?? [] },
    error: null,
  })) as never,
}));
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      providersValueAtom: () => ({
        read: () => [
          {
            instanceId,
            driver: "codex",
            enabled: true,
            models: state.hiddenModels.map((slug) => ({
              slug,
              name: "Saved " + slug,
              isCustom: false,
              capabilities: null,
            })),
          },
        ],
      }),
      scheduledTasksLive: ({ environmentId }: { environmentId: string }) => ({ environmentId }),
      rotateScheduledTaskWebhookToken: { permissionAtom: () => ({ read: () => true }) },
      upsertScheduledTask: "upsert",
      setScheduledTaskEnabled: "toggle",
      runScheduledTaskNow: "run",
      deleteScheduledTask: "remove",
    } as never,
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: string) =>
    ({ upsert: state.upsert, toggle: state.toggle, run: state.run, remove: state.remove })[
      command as "upsert" | "toggle" | "run" | "remove"
    ]) as never,
}));
vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentSettings: (() => ({
    ...DEFAULT_SERVER_SETTINGS,
    providerModelPreferences: {
      [instanceId]: { hiddenModels: state.hiddenModels, modelOrder: [] },
    },
  })) as never,
}));
vi.mock(import("../settings/useSettingsProjectGroups"), async (original) => ({
  ...(await original()),
  useSettingsProjectGroups: () => [],
}));
vi.mock(import("../../hooks/useNowMinute"), async (original) => ({
  ...(await original()),
  useNowMinuteMs: () => Date.parse("2026-10-07T12:00:00Z"),
}));
vi.mock(import("@effect/atom-react"), async (original) => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    ...(await original()),
    useAtomValue: ((atom: {
      read?: (get: (query: { environmentId: string }) => unknown) => unknown;
    }) =>
      typeof atom?.read === "function"
        ? atom.read(({ environmentId }) =>
            AsyncResult.success({ tasks: state.tasks.get(environmentId) ?? [] }),
          )
        : []) as never,
  };
});
// Pickers and icons that read live provider and git state are out of scope here.
vi.mock(import("../../state/queries"), async (original) => ({
  ...(await original()),
  usePaginatedBranches: () => ({
    data: { refs: [], isRepo: true, hasPrimaryRemote: true, nextCursor: null, totalCount: 0 },
    refs: [],
    error: null,
    isPending: false,
    isLoadingFirstPage: false,
    isRefreshing: false,
    isFetchingNextPage: false,
    refresh: () => {},
    loadNext: () => {},
  }),
}));
vi.mock(import("../EnvironmentMachineIcon"), async (original) => ({
  ...(await original()),
  EnvironmentMachineIcon: (() => null) as never,
}));
vi.mock(import("../WorktreeBaseBranchPicker"), async (original) => ({
  ...(await original()),
  WorktreeBaseBranchPicker: (() => null) as never,
}));
vi.mock(import("../chat/ProviderModelPicker"), async (original) => ({
  ...(await original()),
  ProviderModelPicker: (({
    model,
    disabled,
    modelOptionsByInstance,
  }: {
    model: string;
    disabled: boolean;
    modelOptionsByInstance: ReadonlyMap<
      ProviderInstanceId,
      ReadonlyArray<{ slug: string; name: string }>
    >;
  }) => (
    <button type="button" disabled={disabled}>
      {modelOptionsByInstance.get(instanceId)?.find((option) => option.slug === model)?.name ??
        model}
    </button>
  )) as never,
}));
vi.mock(import("../settings/ScopeSentence"), async (original) => ({
  ...(await original()),
  ScopeSentence: (() => null) as never,
}));
vi.mock(import("../ui/sidebar"), async (original) => ({
  ...(await original()),
  SidebarInset: ({ children }: { children?: ReactNode }) => <main>{children}</main>,
}));

import { pressAgain } from "~/test/inlineConfirm";
import { AutomationsPage } from "./AutomationsPage";
import { AutomationEditorDialog } from "./AutomationEditorDialog";
import type { EnvironmentPresentation } from "../../state/environments";
import type { ResolvedSettingsScope } from "../settings/settingsScope";

const primaryId = EnvironmentId.make("primary");
const remoteId = EnvironmentId.make("remote");
const primaryProjectId = ProjectId.make("project-primary");
const remoteProjectId = ProjectId.make("project-remote");
const taskId = ScheduledTaskId.make("task");
const instanceId = ProviderInstanceId.make("codex");
const boundThreadId = ThreadId.make("older-thread");

// Stands in for the thread family read the editor makes when the shell lacks the bound thread.
const threadFamilyRead = {
  snapshotSequence: 1,
  threads: [
    {
      id: boundThreadId,
      title: "Fix login bug",
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
    },
  ],
};

const environment = (environmentId: EnvironmentId, label: string) => ({
  environmentId,
  label,
  connection: { phase: "connected" },
  serverConfig: {
    settings: DEFAULT_SERVER_SETTINGS,
    environment: { platform: { machine: "server" }, capabilities: {} },
  },
});

const task = (projectId: ProjectId): ScheduledTask =>
  ({
    id: taskId,
    title: "Read only automation",
    prompt: "Review recent changes",
    enabled: true,
    schedule: { type: "interval", everyMs: 900_000 },
    projectId,
    threadId: null,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId, model: "gpt-5-codex" },
    runtimeMode: "full-access",
    createdBy: "user",
    creationSource: "web",
    lastRunStatus: "never",
    lastRunAt: null,
    lastRunError: null,
    nextRunAt: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    runCount: 0,
  }) as ScheduledTask;

const scope: ResolvedSettingsScope = {
  kind: "all",
  label: "All environments",
  members: [],
  environmentIds: [primaryId, remoteId],
};

// Dialogs and menus render in a portal, so the whole document is searched.
const pageText = () => document.body.textContent ?? "";
const buttonNamed = (label: string) =>
  [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((button) =>
    button.textContent?.includes(label),
  );
const byLabel = (label: string) =>
  document.querySelectorAll<HTMLElement>(`[aria-label="${label}"]`);
const environmentSelect = () => document.getElementById("scheduled-task-environment");
const click = (element: HTMLElement) => act(async () => element.click());

describe("automation permissions", () => {
  let screen: Screen;

  async function setupTest(locale?: string) {
    await using resources = new AsyncDisposableStack();

    state.environments = [environment(primaryId, "Local"), environment(remoteId, "Remote")];
    state.projects = [
      {
        id: primaryProjectId,
        environmentId: primaryId,
        title: "Local project",
        workspaceRoot: "/local",
      },
      {
        id: remoteProjectId,
        environmentId: remoteId,
        title: "Remote project",
        workspaceRoot: "/remote",
      },
    ];
    state.hiddenModels = [];
    state.permissions = new Set([primaryId, remoteId]);
    state.tasks = new Map();
    state.search = {};
    state.navigate.mockReset();
    state.upsert.mockReset().mockResolvedValue({ _tag: "Success" });
    state.toggle.mockReset().mockResolvedValue({ _tag: "Success" });
    state.run.mockReset().mockResolvedValue({ _tag: "Success" });
    state.remove.mockReset().mockResolvedValue({ _tag: "Success" });
    screen = resources.use(
      await renderUi(null, { router: false, ...(locale === undefined ? {} : { locale }) }),
    );

    return resources.move();
  }

  const renderPage = () => screen.rerender(<AutomationsPage />);

  it("creates in a writable connected environment when the default is read-only", async () => {
    await using _test = await setupTest();
    state.permissions = new Set([remoteId]);
    await renderPage();

    const createButton = buttonNamed("New automation") as HTMLButtonElement;
    expect(createButton.disabled).toBe(false);
    await click(createButton);

    expect(environmentSelect()?.textContent).toContain("Remote");
  });

  it("creates from an empty environment and rechecks its grant before opening", async () => {
    await using _test = await setupTest();
    state.permissions = new Set([remoteId]);
    await renderPage();

    expect(byLabel("New automation on Local")).toHaveLength(0);
    const createButton = byLabel("New automation on Remote")[0]!;
    const useTemplate = page.getByRole("button", { name: "Use template" }).first();
    state.permissions.delete(remoteId);
    await click(createButton);
    await useTemplate.click();
    expect(environmentSelect()).toBeNull();
    await renderPage();
    await expect.element(useTemplate).not.toBeInTheDocument();

    state.permissions.add(remoteId);
    await renderPage();
    await useTemplate.click();
    expect(environmentSelect()?.textContent).toContain("Remote");
    await expect
      .element(page.getByRole("textbox", { name: "Name" }))
      .toHaveValue("Nightly dependency check");
    await expect
      .element(page.getByRole("textbox", { name: "Prompt" }))
      .toHaveValue("Update outdated dependencies and open a PR if tests pass.");
    await expect.element(page.getByLabelText("Run at")).toHaveValue("02:00");
    expect(state.upsert).not.toHaveBeenCalled();
  });

  it("shows the current webhook URL and saves without replacing a stored signature", async () => {
    await using _test = await setupTest();
    const signature = {
      header: "x-hub-signature-256",
      encoding: "hex",
      prefix: "sha256=",
    } as const;
    state.tasks.set(primaryId, [
      {
        ...task(primaryProjectId),
        schedule: { type: "webhook", signature },
        webhook: { path: "/api/hooks/task/token", url: null, hasSecret: true },
      },
    ]);
    state.search = { environmentId: primaryId, taskId };
    await renderPage();
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Webhook URL"]')?.value).toBe(
      "https://example.test/api/hooks/task/token",
    );
    await page.getByRole("button", { name: "Save automation" }).click();
    expect(state.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          requireWebhookSignature: true,
          schedule: { type: "webhook", signature: undefined, maxDeliveryAgeMinutes: null },
        }),
      }),
    );
  });

  it("opens a read-only editor for a deep-linked task without enabling edits", async () => {
    await using _test = await setupTest();
    const existing = task(primaryProjectId);
    state.tasks.set(primaryId, [existing]);
    state.permissions.delete(primaryId);
    state.search = { environmentId: primaryId, taskId };

    await renderPage();

    expect(pageText()).toContain("Edit automation");
    expect(pageText()).toContain("This connection does not have permission to manage automations.");
    expect(document.querySelector("fieldset")?.disabled).toBe(true);
    expect((buttonNamed("Save automation") as HTMLButtonElement).disabled).toBe(true);
  });

  it.each([
    { runs: "in new threads", threadId: null, hidden: "gpt-5-codex" },
    { runs: "in one thread", threadId: boundThreadId, hidden: "gpt-5.5" },
  ])("names the hidden model of an automation that runs $runs", async ({ threadId, hidden }) => {
    await using _test = await setupTest();
    state.hiddenModels = [hidden];
    state.tasks.set(primaryId, [{ ...task(primaryProjectId), threadId }]);
    state.search = { environmentId: primaryId, taskId };
    await renderPage();
    await expect
      .element(
        page.getByRole("dialog").getByRole("button", { name: `Saved ${hidden}`, exact: true }),
      )
      .toBeVisible();
  });

  it("keeps a linked automation's unsaved edits across a disconnect and reconnect", async () => {
    await using _test = await setupTest();
    state.tasks.set(primaryId, [{ ...task(primaryProjectId), threadId: boundThreadId }]);
    state.search = { environmentId: primaryId, taskId };
    await renderPage();
    await expect.element(page.getByRole("dialog").getByText("Fix login bug")).toBeVisible();
    const name = page.getByRole("dialog").getByRole("textbox", { name: "Name" });
    await expect.element(name).toHaveValue("Read only automation");
    await userEvent.fill(name, "Review stale changes");

    const connected = state.environments[0]!;
    state.environments[0] = {
      ...connected,
      connection: { phase: "disconnected" },
      serverConfig: null,
    };
    await renderPage();
    await expect.element(name).toHaveValue("Review stale changes");

    state.environments[0] = connected;
    await renderPage();
    await expect.element(name).toHaveValue("Review stale changes");
  });

  it.each([null, ThreadId.make("another-thread")])(
    "lets older environments change the thread that controls the model to %s",
    async (nextThreadId) => {
      await using _test = await setupTest();
      state.tasks.set(primaryId, [{ ...task(primaryProjectId), threadId: boundThreadId }]);
      state.search = { environmentId: primaryId, taskId };
      await renderPage();
      await expect.element(page.getByRole("dialog").getByText("Fix login bug")).toBeVisible();
      await expect
        .element(page.getByRole("dialog").getByRole("button", { name: "gpt-5.5", exact: true }))
        .toBeDisabled();
      const destination = page.getByLabelText("Destination", { exact: true });
      await destination.click();
      await page.getByRole("option", { name: "New thread each run" }).click();
      await expect.element(destination).toHaveTextContent("New thread each run");
      if (nextThreadId !== null) {
        await destination.click();
        await page.getByRole("option", { name: "Release notes" }).click();
      }
      await page.getByRole("button", { name: "Save automation" }).click();
      expect(state.upsert).toHaveBeenCalledOnce();
      const { input } = state.upsert.mock.calls[0]![0];
      expect(input.threadId).toBe(nextThreadId);
      expect(input.unbindThread).toBe(nextThreadId === null ? true : undefined);
      expect(input).not.toHaveProperty("threadMode");
    },
  );

  it("keeps an editor the user opened when the linked automation loads later", async () => {
    await using _test = await setupTest();
    state.search = { environmentId: primaryId, taskId };
    await renderPage();
    await click(buttonNamed("New automation")!);
    const dialog = page.getByRole("dialog");
    const name = dialog.getByRole("textbox", { name: "Name" });
    await userEvent.fill(name, "My draft");

    state.tasks.set(primaryId, [task(primaryProjectId)]);
    await renderPage();

    await expect.element(dialog.getByRole("heading", { name: "New automation" })).toBeVisible();
    await expect.element(name).toHaveValue("My draft");
  });

  it("rechecks permission at submit after access is revoked while the editor is open", async () => {
    await using _test = await setupTest();
    const existing = task(remoteProjectId);
    state.tasks.set(remoteId, [existing]);
    const connectedEnvironments = [state.environments[1] as unknown as EnvironmentPresentation];
    const dialog = () => (
      <AutomationEditorDialog
        initialEnvironmentId={remoteId}
        task={existing}
        scope={scope}
        connectedEnvironments={connectedEnvironments}
        onClose={vi.fn()}
      />
    );

    await screen.rerender(dialog());

    const saveButton = buttonNamed("Save automation") as HTMLButtonElement;
    expect(saveButton.disabled).toBe(false);
    state.permissions.delete(remoteId);
    await click(saveButton);

    expect(state.upsert).not.toHaveBeenCalled();
    await screen.rerender(dialog());
    expect(document.querySelector("fieldset")?.disabled).toBe(true);
    expect((buttonNamed("Save automation") as HTMLButtonElement).disabled).toBe(true);
  });

  it("saves an automation another client moved out of the project in scope", async () => {
    await using _test = await setupTest();
    const movedProjectId = ProjectId.make("project-moved");
    state.projects.push({
      id: movedProjectId,
      environmentId: primaryId,
      title: "Moved project",
      workspaceRoot: "/moved",
    });
    const existing = task(primaryProjectId);
    state.tasks.set(primaryId, [existing]);
    const dialog = () => (
      <AutomationEditorDialog
        initialEnvironmentId={primaryId}
        task={existing}
        scope={
          {
            ...scope,
            kind: "project",
            group: {
              memberProjectRefs: [{ environmentId: primaryId, projectId: primaryProjectId }],
            },
            environmentIds: [primaryId],
          } as unknown as ResolvedSettingsScope
        }
        connectedEnvironments={[state.environments[0] as unknown as EnvironmentPresentation]}
        onClose={vi.fn()}
      />
    );
    await screen.rerender(dialog());
    state.tasks.set(primaryId, [{ ...existing, projectId: movedProjectId }]);
    await screen.rerender(dialog());
    await userEvent.fill(page.getByRole("textbox", { name: "Name" }), "New title");
    await page.getByRole("button", { name: "Save automation" }).click();
    expect(state.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ title: "New title", projectId: movedProjectId }),
      }),
    );
  });

  it("rechecks permission before a retained edit action opens the editor", async () => {
    await using _test = await setupTest();
    state.tasks.set(remoteId, [task(remoteProjectId)]);
    await renderPage();
    await click(byLabel("Actions for Read only automation")[0]!);
    const edit = buttonNamed("Edit");
    expect(edit).toBeDefined();

    state.permissions.delete(remoteId);
    await click(edit!);

    expect(pageText()).not.toContain("Edit automation");
  });

  it("opens the editor from a row but not from the row's controls", async () => {
    await using _test = await setupTest();
    const runError = "Provider instance is disabled";
    state.tasks.set(remoteId, [
      { ...task(remoteProjectId), lastRunStatus: "failed", lastRunError: runError },
    ]);
    await renderPage();

    await click(byLabel("Pause Read only automation")[0]!);
    await click(byLabel("Actions for Read only automation")[0]!);
    await click(buttonNamed("Run now")!);
    await click(buttonNamed(runError)!);
    expect(state.toggle).toHaveBeenCalledOnce();
    expect(state.run).toHaveBeenCalledOnce();
    await expect.element(page.getByRole("dialog").getByText(runError)).toBeVisible();
    expect(pageText()).not.toContain("Edit automation");

    await click(document.querySelector<HTMLElement>("tbody td")!);
    expect(pageText()).toContain("Edit automation");
  });

  it("folds environments without automations into one line", async () => {
    await using _test = await setupTest();
    state.tasks.set(remoteId, [task(remoteProjectId)]);
    await renderPage();

    const rows = [...document.querySelectorAll("tbody tr")].map((row) => row.textContent);
    expect(rows).toEqual([expect.stringContaining("Remote")]);
    expect(pageText()).toContain("No automations on Local");
  });

  it("shows loading instead of disconnected while an environment's config is pending", async () => {
    await using _test = await setupTest();
    const remote = (phase: string) => ({
      ...environment(remoteId, "Remote"),
      connection: { phase },
      serverConfig: null,
    });
    for (const phase of ["connecting", "connected"]) {
      state.environments = [remote(phase)];
      await renderPage();
      expect(byLabel("Loading automations")).toHaveLength(1);
      expect(pageText()).not.toContain("Environment disconnected");
    }
    state.environments = [environment(primaryId, "Local"), remote("connecting")];
    await renderPage();
    expect(pageText()).toContain("Loading automations on Remote");
    expect(pageText()).not.toContain("Not connected");
    expect(pageText()).not.toContain("No automations");
    state.environments = [environment(primaryId, "Local"), remote("disconnected")];
    await renderPage();
    expect(pageText()).toContain("Not connected: Remote");
  });

  it("lists a single environment's automations and flags a link it does not have", async () => {
    await using _test = await setupTest();
    state.environments = [environment(remoteId, "Remote")];
    state.tasks.set(remoteId, [task(remoteProjectId)]);
    state.search = { environmentId: remoteId, taskId: ScheduledTaskId.make("missing") };
    await renderPage();

    expect(pageText()).toContain("Read only automation");
    expect(pageText()).toContain("Automation unavailable");
    expect(pageText()).not.toContain("Edit automation");
  });

  it("blocks retained row actions after the environment grant is revoked", async () => {
    await using _test = await setupTest();
    state.tasks.set(remoteId, [task(remoteProjectId)]);
    await renderPage();
    const toggle = byLabel("Pause Read only automation")[0]!;
    const openActions = () => click(byLabel("Actions for Read only automation")[0]!);

    await openActions();
    expect(buttonNamed("Run now")).toBeDefined();
    await click(buttonNamed("Delete")!);
    state.permissions.delete(remoteId);

    await click(toggle);
    await pressAgain(buttonNamed("Confirm delete")!);
    if (!buttonNamed("Run now")) await openActions();
    await click(buttonNamed("Run now")!);

    expect(state.toggle).not.toHaveBeenCalled();
    expect(state.run).not.toHaveBeenCalled();
    expect(state.remove).not.toHaveBeenCalled();
  });

  it.each([
    { locale: "en", one: "minute", other: "minutes" },
    { locale: "de", one: "Minute", other: "Minuten" },
  ])(
    "labels intervals of 1, 15 and 1.5 as $one or $other in $locale",
    async ({ locale, one, other }) => {
      await using _test = await setupTest(locale);
      state.tasks.set(primaryId, [
        { ...task(primaryProjectId), schedule: { type: "interval", everyMs: 60_000 } },
      ]);
      state.search = { environmentId: primaryId, taskId };
      await renderPage();
      const interval = page.elementLocator(document.getElementById("scheduled-task-interval")!);
      const unit = () =>
        document.getElementById("scheduled-task-interval")?.parentElement?.nextElementSibling;

      await expect.element(interval).toHaveValue(1);
      expect(unit()?.textContent).toBe(one);
      await userEvent.fill(interval, "15");
      await vi.waitFor(() => expect(unit()?.textContent).toBe(other));
      await userEvent.fill(interval, "1.5");
      await vi.waitFor(() => expect(unit()?.textContent).toBe(other));
    },
  );
});

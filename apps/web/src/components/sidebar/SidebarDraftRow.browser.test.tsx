import { scopeProjectRef, scopeThreadRef } from "@supaterm/client-runtime/environment";
import { EnvironmentId, MessageId, ProjectId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { Profiler, type DragEvent as ReactDragEvent } from "react";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { formatAssistantCitationForComposer } from "../../composer-logic";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { ALL_SIDEBAR_SCOPE } from "../../sidebarProjectGrouping";
import { SidebarDraftRow, useSidebarDrafts } from "./SidebarDraftRow";

const NO_TERMINAL_LABELS: ReadonlyMap<string, string> = new Map();

const noop = () => {};

function DraftRows(props: {
  routeDraftId?: string | null;
  terminalLabels?: ReadonlyMap<string, string>;
  projectDisplayNameByKey?: ReadonlyMap<string, string>;
  onFileDropDraft?: (draftId: DraftId, files: File[]) => void;
}) {
  const routeDraftId = props.routeDraftId ?? null;
  const terminalLabels = props.terminalLabels ?? NO_TERMINAL_LABELS;
  const drafts = useSidebarDrafts(ALL_SIDEBAR_SCOPE, routeDraftId, terminalLabels);
  return drafts.drafts.map(({ draftId, environmentId, projectId }) => (
    <SidebarDraftRow
      key={draftId}
      draftId={draftId}
      frozenComposer={draftId === routeDraftId ? drafts.routeDraftComposer : null}
      terminalLabels={terminalLabels}
      detailed
      showProjectIcon
      project={null}
      projectIconFallbacks={undefined}
      projectDisplayName={
        props.projectDisplayNameByKey?.get(`${environmentId}:${projectId}`) ?? null
      }
      isActive={draftId === routeDraftId}
      inOtherPane={false}
      jumpLabel={null}
      onNavigate={noop}
      onContextMenu={noop}
      onFileDrop={props.onFileDropDraft ?? noop}
    />
  ));
}

it("keeps draft previews current through edits, promotion and removal", async () => {
  const initial = useComposerDraftStore.getState();
  using _store = {
    [Symbol.dispose]: () => useComposerDraftStore.setState(initial, true),
  };
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    draftThreadsByThreadKey: {},
    logicalProjectDraftThreadKeyByLogicalProjectKey: {},
  });
  const environmentId = EnvironmentId.make("draft-preview-environment");
  const projectRef = scopeProjectRef(environmentId, ProjectId.make("draft-preview-project"));
  const draftId = DraftId.make("draft-preview");
  const threadId = ThreadId.make("draft-preview-thread");
  const onRender = vi.fn();
  await using screen = await render(
    <Profiler id="draft-block" onRender={onRender}>
      <ul>
        <DraftRows />
      </ul>
    </Profiler>,
  );
  const row = screen.getByTestId("sidebar-draft-row");
  await expect.element(row).not.toBeInTheDocument();

  await act(() => {
    initial.setProjectDraftThreadId(projectRef, draftId, { threadId });
    initial.setPrompt(draftId, "First draft preview");
  });
  await expect.element(row).toHaveAccessibleName("First draft preview, Unsent draft");

  const rendersBeforeOtherComposer = onRender.mock.calls.length;
  await act(() =>
    initial.setPrompt(scopeThreadRef(environmentId, ThreadId.make("other")), "Other composer"),
  );
  expect(onRender).toHaveBeenCalledTimes(rendersBeforeOtherComposer);
  await act(() => initial.setPrompt(draftId, "Updated draft preview"));
  await expect.element(row).toHaveAccessibleName("Updated draft preview, Unsent draft");

  const quote = "Cache the parsed config per worktree.";
  const citation = formatAssistantCitationForComposer({
    version: 1,
    environmentId,
    threadId: ThreadId.make("source-thread"),
    messageId: MessageId.make("source-message"),
    text: quote,
    start: 0,
    end: quote.length,
    prefix: "",
    suffix: "",
  });
  await act(() => initial.setPrompt(draftId, `${citation}Why per worktree?`));
  await expect.element(row).toHaveAccessibleName(`${quote} Why per worktree?, Unsent draft`);

  await act(() => initial.markDraftThreadPromoting(draftId));
  await expect.element(row).not.toBeInTheDocument();
  await act(() => initial.clearDraftThread(draftId));

  const nextDraftId = DraftId.make("next-draft-preview");
  await act(() => {
    initial.setProjectDraftThreadId(projectRef, nextDraftId, { threadId: ThreadId.make("next") });
    initial.setPrompt(nextDraftId, "Next draft preview");
  });
  await expect.element(row).toHaveAccessibleName("Next draft preview, Unsent draft");
  await act(() => initial.clearDraftThread(nextDraftId));
  await expect.element(row).not.toBeInTheDocument();
});

it("lays a right-to-left project name out right to left in a draft preview", async () => {
  const initial = useComposerDraftStore.getState();
  using _store = {
    [Symbol.dispose]: () => useComposerDraftStore.setState(initial, true),
  };
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    draftThreadsByThreadKey: {},
    logicalProjectDraftThreadKeyByLogicalProjectKey: {},
  });
  const environmentId = EnvironmentId.make("draft-rtl-environment");
  const projectId = ProjectId.make("draft-rtl-project");
  const draftId = DraftId.make("draft-rtl");
  const projectName = "API مشروع الموقع الجديد";
  await using screen = await render(
    <ul>
      <DraftRows
        projectDisplayNameByKey={new Map([[`${environmentId}:${projectId}`, projectName]])}
      />
    </ul>,
  );

  await act(() => {
    initial.setProjectDraftThreadId(scopeProjectRef(environmentId, projectId), draftId, {
      threadId: ThreadId.make("draft-rtl-thread"),
    });
    initial.setPrompt(draftId, "Plan the launch");
  });

  await expect.element(screen.getByText(projectName)).toHaveStyle({ direction: "rtl" });
});

it("does not re-render while typing in the open draft", async () => {
  const initial = useComposerDraftStore.getState();
  using _store = {
    [Symbol.dispose]: () => useComposerDraftStore.setState(initial, true),
  };
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    draftThreadsByThreadKey: {},
    logicalProjectDraftThreadKeyByLogicalProjectKey: {},
  });
  const environmentId = EnvironmentId.make("open-draft-environment");
  const draftId = DraftId.make("open-draft");
  initial.setProjectDraftThreadId(
    scopeProjectRef(environmentId, ProjectId.make("open-draft-project")),
    draftId,
    { threadId: ThreadId.make("open-draft-thread") },
  );
  initial.setPrompt(draftId, "Frozen preview");
  const onRender = vi.fn();
  await using screen = await render(
    <Profiler id="draft-block" onRender={onRender}>
      <ul>
        <DraftRows routeDraftId={draftId} />
      </ul>
    </Profiler>,
  );
  const row = screen.getByTestId("sidebar-draft-row");
  await expect.element(row).toHaveAccessibleName("Frozen preview, Unsent draft");

  const rendersBeforeTyping = onRender.mock.calls.length;
  await act(() => initial.setPrompt(draftId, "Frozen preview, now edited"));
  expect(onRender).toHaveBeenCalledTimes(rendersBeforeTyping);
  await expect.element(row).toHaveAccessibleName("Frozen preview, Unsent draft");
});

it("claims file drags so the sidebar folder drop zone leaves them alone", async () => {
  const initial = useComposerDraftStore.getState();
  using _store = {
    [Symbol.dispose]: () => useComposerDraftStore.setState(initial, true),
  };
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    draftThreadsByThreadKey: {},
    logicalProjectDraftThreadKeyByLogicalProjectKey: {},
  });
  const environmentId = EnvironmentId.make("draft-drop-environment");
  const draftId = DraftId.make("draft-drop");
  initial.setProjectDraftThreadId(
    scopeProjectRef(environmentId, ProjectId.make("draft-drop-project")),
    draftId,
    { threadId: ThreadId.make("draft-drop-thread") },
  );
  initial.setPrompt(draftId, "Drop an image here");
  // SidebarFolderDrop only steps aside for drags a row already prevented.
  const claimedByRow: Record<string, boolean> = {};
  const recordClaim = (event: ReactDragEvent) => {
    claimedByRow[event.type] = event.defaultPrevented;
  };
  const onFileDropDraft = vi.fn();
  await using screen = await render(
    <div onDragEnter={recordClaim} onDragOver={recordClaim} onDrop={recordClaim}>
      <ul>
        <DraftRows onFileDropDraft={onFileDropDraft} />
      </ul>
    </div>,
  );
  const row = screen.getByTestId("sidebar-draft-row");
  await expect.element(row).toBeInTheDocument();

  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(new File(["png"], "shot.png", { type: "image/png" }));
  for (const type of ["dragenter", "dragover", "drop"]) {
    row
      .element()
      .dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
  }

  expect(claimedByRow).toEqual({ dragenter: true, dragover: true, drop: true });
  expect(onFileDropDraft).toHaveBeenCalledWith(draftId, [
    expect.objectContaining({ name: "shot.png" }),
  ]);
});

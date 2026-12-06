import { describe, expect, it } from "vite-plus/test";

import {
  isFirstRunWorkspaceProvenanceAuthoritative,
  isFreshFirstRunWorkspace,
  resolveFirstRunDecision,
  resolveHostedFirstRunDecision,
  transitionFirstRunGateState,
} from "./firstRun.logic";

const freshWorkspace = {
  enabled: true,
  hydrated: true,
  completed: false,
  bootstrapped: true,
  authoritative: true,
  workspaceAuthoritative: true,
  workspaceProvenanceAuthoritative: true,
  catalogReady: true,
  serverConfigAvailable: true,
  workspaceFresh: true,
  projectCount: 1,
  threadCount: 1,
} as const;

describe("resolveFirstRunDecision", () => {
  it("opens the wizard for an authoritative fresh workspace", () => {
    expect(resolveFirstRunDecision(freshWorkspace)).toEqual({
      decision: "wizard",
      persistCompletion: false,
    });
  });

  it("backfills completion once existing projects are confirmed by the server", () => {
    expect(
      resolveFirstRunDecision({
        ...freshWorkspace,
        projectCount: 3,
        workspaceFresh: false,
      }),
    ).toEqual({
      decision: "app",
      persistCompletion: true,
    });
  });

  it("waits when the initial welcome is pending and opens the wizard after completion", () => {
    const pendingProvenance = isFirstRunWorkspaceProvenanceAuthoritative({
      welcomeReceived: true,
      bootstrapStatus: "pending",
    });
    expect(
      resolveFirstRunDecision({
        ...freshWorkspace,
        workspaceProvenanceAuthoritative: pendingProvenance,
      }),
    ).toEqual({ decision: "pending", persistCompletion: false });

    const completedProvenance = isFirstRunWorkspaceProvenanceAuthoritative({
      welcomeReceived: true,
      bootstrapStatus: "complete",
    });
    expect(
      resolveFirstRunDecision({
        ...freshWorkspace,
        workspaceProvenanceAuthoritative: completedProvenance,
      }),
    ).toEqual({ decision: "wizard", persistCompletion: false });
  });

  it("does not wait for server data after onboarding is already complete", () => {
    expect(
      resolveFirstRunDecision({
        ...freshWorkspace,
        authoritative: false,
        bootstrapped: false,
        completed: true,
        serverConfigAvailable: false,
      }),
    ).toEqual({
      decision: "app",
      persistCompletion: false,
    });
  });
});

describe("transitionFirstRunGateState", () => {
  it("keeps recovery visible while evidence remains pending", () => {
    const state = { decision: "pending", stalled: true } as const;
    expect(transitionFirstRunGateState(state, { type: "evidence", decision: "pending" })).toBe(
      state,
    );
  });

  it("allows authoritative wizard evidence to replace an app decision", () => {
    expect(
      transitionFirstRunGateState(
        { decision: "app", stalled: false },
        { type: "evidence", decision: "wizard" },
      ),
    ).toEqual({ decision: "wizard", stalled: false });
  });
});

describe("resolveHostedFirstRunDecision", () => {
  it("waits for the saved environment catalog before judging a hosted install", () => {
    expect(
      resolveHostedFirstRunDecision({
        hydrated: true,
        completed: false,
        catalogReady: false,
        environmentCount: 0,
      }),
    ).toEqual({
      decision: "pending",
      persistCompletion: false,
    });
  });

  it("opens onboarding when a hosted install has no saved environments", () => {
    expect(
      resolveHostedFirstRunDecision({
        hydrated: true,
        completed: false,
        catalogReady: true,
        environmentCount: 0,
      }),
    ).toEqual({
      decision: "wizard",
      persistCompletion: false,
    });
  });

  it("keeps Connections reachable for a remote-only desktop predating onboarding", () => {
    expect(
      resolveHostedFirstRunDecision({
        hydrated: true,
        completed: false,
        catalogReady: true,
        environmentCount: 0,
        localEnvironmentDisabled: true,
      }),
    ).toEqual({ decision: "app", persistCompletion: true });
  });

  it("backfills onboarding for a hosted install with saved environments", () => {
    expect(
      resolveHostedFirstRunDecision({
        hydrated: true,
        completed: false,
        catalogReady: true,
        environmentCount: 1,
      }),
    ).toEqual({
      decision: "app",
      persistCompletion: true,
    });
  });

  it("opens the app immediately after hosted onboarding is complete", () => {
    expect(
      resolveHostedFirstRunDecision({
        hydrated: true,
        completed: true,
        catalogReady: false,
        environmentCount: 0,
      }),
    ).toEqual({
      decision: "app",
      persistCompletion: false,
    });
  });
});

const primaryEnvironmentId = "primary-environment";
const bootstrapProject = {
  id: "bootstrap-project",
  environmentId: primaryEnvironmentId,
  workspaceRoot: "/projects/current",
};
const bootstrapThread = {
  id: "bootstrap-thread",
  projectId: bootstrapProject.id,
  environmentId: primaryEnvironmentId,
  latestRun: null,
  latestUserMessageAt: null,
  runtime: null,
};

describe("isFreshFirstRunWorkspace", () => {
  it("accepts only the unused project and thread created from the server cwd", () => {
    expect(
      isFreshFirstRunWorkspace({
        primaryEnvironmentId,
        serverCwd: "/projects/current/",
        bootstrapProjectId: bootstrapProject.id,
        bootstrapThreadId: bootstrapThread.id,
        bootstrapProjectCreated: true,
        bootstrapThreadCreated: true,
        projects: [bootstrapProject],
        threads: [bootstrapThread],
      }),
    ).toBe(true);
  });

  it("rejects an existing unused cwd project and thread reused by startup", () => {
    expect(
      isFreshFirstRunWorkspace({
        primaryEnvironmentId,
        serverCwd: "/projects/current",
        bootstrapProjectId: bootstrapProject.id,
        bootstrapThreadId: bootstrapThread.id,
        bootstrapProjectCreated: false,
        bootstrapThreadCreated: false,
        projects: [bootstrapProject],
        threads: [bootstrapThread],
      }),
    ).toBe(false);
  });
});

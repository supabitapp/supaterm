import { Action, ActionPanel, Color, Icon, Widget } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { useEffect } from "react";
import {
  type ActivityStatus,
  type Snapshot,
  type Thread,
  loadSnapshot,
  signIn,
  signOut,
} from "../supaterm";

const LIVE_REFRESH_MS = 5_000;
const MAX_ITEMS = 12;
const SNAPSHOT_VERSION = 3;

const STATUS: Record<ActivityStatus, { label: string; long: string; color: Color.Dynamic }> = {
  user_input: {
    label: "Input",
    long: "Question waiting",
    color: { light: "#5856D6", dark: "#A6B5FC" },
  },
  failed: { label: "Failed", long: "Run failed", color: { light: "#FF3B30", dark: "#FCA6A6" } },
  starting: { label: "Connecting", long: "Working", color: { light: "#007AFF", dark: "#7DD4FC" } },
  working: { label: "Working", long: "Working", color: { light: "#007AFF", dark: "#7DD4FC" } },
  completed: {
    label: "Completed",
    long: "Run completed",
    color: { light: "#34C759", dark: "#6EE8B8" },
  },
};

function summarize(threads: ReadonlyArray<Thread>) {
  const waiting = threads.filter((thread) => thread.status === "user_input").length;
  const active =
    waiting +
    threads.filter((thread) => thread.status === "working" || thread.status === "starting").length;
  return {
    title:
      active > 0
        ? `${active} active ${active === 1 ? "agent" : "agents"}`
        : STATUS[threads[0].status].long,
    attention:
      waiting > 0
        ? {
            value: `${waiting} ${waiting === 1 ? "needs" : "need"} attention`,
            color: STATUS.user_input.color,
          }
        : undefined,
  };
}

function ThreadActions({ thread }: { thread: Thread }) {
  return (
    <ActionPanel>
      {thread.appUrl && (
        <Action.Open title="Open Thread" icon={Icon.AppWindow} target={thread.appUrl} />
      )}
      {thread.webUrl && <Action.OpenInBrowser url={thread.webUrl} />}
      {thread.webUrl && <Action.CopyToClipboard title="Copy Link" content={thread.webUrl} />}
    </ActionPanel>
  );
}

function Activity({ threads }: { threads: ReadonlyArray<Thread> }) {
  if (threads.length === 0) return null;
  const summary = summarize(threads);
  return (
    <>
      <Widget.List.Item
        id="summary"
        title={summary.title}
        subtitle={summary.attention}
        icon="icon.png"
        actions={<ThreadActions thread={threads[0]} />}
      />
      {threads.slice(0, MAX_ITEMS - 1).map((thread) => (
        <Widget.List.Item
          key={thread.id}
          id={thread.id}
          title={thread.title}
          subtitle={thread.project}
          accessories={[
            {
              text: { value: STATUS[thread.status].label, color: STATUS[thread.status].color },
              tooltip: [
                STATUS[thread.status].long,
                thread.machine,
                new Date(thread.updatedAt).toLocaleString(),
              ]
                .filter(Boolean)
                .join(" · "),
            },
          ]}
          actions={<ThreadActions thread={thread} />}
        />
      ))}
    </>
  );
}

function emptyState(snapshot: Snapshot | undefined, error: Error | undefined) {
  if (error) return <Widget.EmptyState title="Couldn't load threads" subtitle={error.message} />;
  switch (snapshot?.kind) {
    case "signed-out":
      return <Widget.EmptyState title="Connect Supaterm" subtitle="Press Enter to sign in" />;
    case "unreachable":
      return <Widget.EmptyState title="Supaterm is offline" subtitle={snapshot.reason} />;
    default:
      return <Widget.EmptyState title="All caught up" subtitle="No threads need you" />;
  }
}

export default function Threads() {
  const { data, error, isLoading, revalidate } = useCachedPromise(
    (_version: number) => loadSnapshot(),
    [SNAPSHOT_VERSION],
    {
      onError: () => {},
    },
  );

  useEffect(() => {
    const timer = setInterval(revalidate, LIVE_REFRESH_MS);
    return () => clearInterval(timer);
  }, [revalidate]);

  const origin = data?.origin;

  return (
    <Widget.List
      isLoading={isLoading}
      layout={Widget.List.Layout.Rows}
      actions={
        <ActionPanel>
          {data?.kind === "signed-out" && (
            <Action
              title="Sign In"
              icon={Icon.Person}
              onAction={async () => {
                await signIn(data.origin);
                revalidate();
              }}
            />
          )}
          <Action.Open title="New Thread" icon={Icon.Plus} target="supaterm://new" />
          {origin && <Action.OpenInBrowser title="Open in Browser" url={origin} />}
          <Action title="Reload" icon={Icon.ArrowClockwise} onAction={revalidate} />
          {data?.kind === "ready" && (
            <Action
              title="Sign Out"
              icon={Icon.Logout}
              style={Action.Style.Destructive}
              onAction={async () => {
                await signOut(data.origin);
                revalidate();
              }}
            />
          )}
        </ActionPanel>
      }
    >
      {emptyState(data, error)}
      {data?.kind === "ready" && <Activity threads={data.threads} />}
    </Widget.List>
  );
}

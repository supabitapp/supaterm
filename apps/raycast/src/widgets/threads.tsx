import { Action, ActionPanel, Color, Icon, Widget } from "@raycast/api";
import { useCachedPromise } from "@raycast/utils";
import { useEffect } from "react";
import {
  type Attention,
  type Snapshot,
  type Thread,
  loadSnapshot,
  signIn,
  signOut,
} from "../supaterm";

const LIVE_REFRESH_MS = 5_000;

const ATTENTION: Record<Attention, { icon: Icon; color: Color; label: string }> = {
  "needs-input": { icon: Icon.QuestionMarkCircle, color: Color.Orange, label: "Needs input" },
  failed: { icon: Icon.XMarkCircle, color: Color.Red, label: "Failed" },
  working: { icon: Icon.CircleProgress50, color: Color.Blue, label: "Working" },
  ready: { icon: Icon.CheckCircle, color: Color.Green, label: "Ready for review" },
};

function age(updatedAt: number): string {
  const minutes = Math.floor((Date.now() - updatedAt) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

function ThreadItem({ thread }: { thread: Thread }) {
  const attention = ATTENTION[thread.attention];
  return (
    <Widget.List.Item
      id={thread.id}
      title={thread.title}
      subtitle={thread.project}
      icon={{
        value: { source: attention.icon, tintColor: attention.color },
        tooltip: attention.label,
      }}
      accessories={[
        { text: age(thread.updatedAt), tooltip: new Date(thread.updatedAt).toLocaleString() },
      ]}
      actions={
        <ActionPanel>
          {thread.appUrl && (
            <Action.Open title="Open Thread" icon={Icon.AppWindow} target={thread.appUrl} />
          )}
          {thread.webUrl && <Action.OpenInBrowser url={thread.webUrl} />}
          {thread.webUrl && <Action.CopyToClipboard title="Copy Link" content={thread.webUrl} />}
        </ActionPanel>
      }
    />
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
  const { data, error, isLoading, revalidate } = useCachedPromise(loadSnapshot, [], {
    onError: () => {},
  });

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
      {data?.kind === "ready" &&
        data.threads.map((thread) => <ThreadItem key={thread.id} thread={thread} />)}
    </Widget.List>
  );
}

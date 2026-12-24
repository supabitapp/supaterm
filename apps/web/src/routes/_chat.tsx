import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";

import { ChatPaneWorkspace } from "../components/chatPanes/ChatPaneWorkspace";
import { GlobalVoiceInputIndicator } from "../components/chat/GlobalVoiceInputIndicator";
import { SidebarInset } from "../components/ui/sidebar";
import { ThreadLinkPrompt } from "../components/promptLinks/ThreadLinkPrompt";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { rememberPairingReturnPath } from "../pairingReturnPath";

function ChatRouteLayout() {
  // Render both routes here so draft promotion keeps the same ChatView mounted.
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  return (
    <>
      {shownTarget?.kind === "server" && !modalOpen ? (
        <ThreadLinkPrompt threadRef={shownTarget.threadRef} />
      ) : null}
      {shownTarget ? (
        <ChatPaneWorkspace target={shownTarget} background={modalOpen} />
      ) : modalOpen ? (
        <SidebarInset />
      ) : (
        <Outlet />
      )}
      {modalOpen ? <Outlet /> : null}
      <GlobalVoiceInputIndicator hidden={modalOpen} />
    </>
  );
}

export const Route = createFileRoute("/_chat")({
  beforeLoad: async ({ context }) => {
    if (
      context.authGateState.status !== "authenticated" &&
      context.authGateState.status !== "hosted-static"
    ) {
      rememberPairingReturnPath(
        window.location.pathname + window.location.search + window.location.hash,
      );
      throw redirect({ to: "/pair", replace: true });
    }
  },
  component: ChatRouteLayout,
});

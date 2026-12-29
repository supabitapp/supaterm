import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2ProviderFailureClass } from "@supaterm/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { useDelayedStatus } from "../../hooks/useDelayedStatus";
import { Alert, AlertTitle } from "../ui/alert";
import { Spinner } from "../ui/spinner";
import {
  dismissProviderStatusBannerForSession,
  ProviderStatusBanner,
} from "./ProviderStatusBanner";
import { dismissThreadErrorBannerForSession, ThreadErrorBanner } from "./ThreadErrorBanner";

/**
 * The find bar and banners pinned above the timeline, stacked so neither covers the other.
 * The dismiss handlers are built here from plain values, so a ChatView render that changes
 * neither banner leaves both cached.
 */
export function ChatBannerLane(props: {
  environmentId: EnvironmentId;
  routeThreadKey: string;
  rewindStatus: string | null;
  providerStatus: ServerProvider | null;
  providerStatusDismissalKey: string | null;
  onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
  threadId: ThreadId;
  threadError: string | null;
  threadErrorClass: OrchestrationV2ProviderFailureClass | null;
  threadErrorCode: string | null;
  threadErrorBannerKey: string | null;
  setThreadError: (threadId: ThreadId | null, error: string | null) => void;
  setThreadErrorBannerDismissTick: Dispatch<SetStateAction<number>>;
  children?: ReactNode;
}) {
  const {
    routeThreadKey,
    rewindStatus,
    providerStatus,
    providerStatusDismissalKey,
    onOpenProviderSetup,
    threadId,
    threadError,
    threadErrorClass,
    threadErrorCode,
    threadErrorBannerKey,
    setThreadError,
    setThreadErrorBannerDismissTick,
    children,
  } = props;
  const shownRewind = useDelayedStatus(
    rewindStatus === null ? "" : routeThreadKey,
    rewindStatus,
    150,
  );
  return (
    <div className="chat-banner-lane pointer-events-none absolute top-0 z-20 flex flex-col">
      {children}
      <div aria-live="polite" className="mx-auto w-fit max-w-[calc(100%-2rem)] not-empty:pt-3">
        {shownRewind !== null ? (
          <Alert role="presentation" size="compact" surface="glass">
            <Spinner aria-hidden="true" />
            <AlertTitle>{shownRewind}</AlertTitle>
          </Alert>
        ) : null}
      </div>
      <ProviderStatusBanner
        key={`provider:${routeThreadKey}`}
        environmentId={props.environmentId}
        status={providerStatus}
        onDismiss={() => dismissProviderStatusBannerForSession(providerStatusDismissalKey)}
        onOpenProviderSetup={onOpenProviderSetup}
      />
      <ThreadErrorBanner
        key={`error:${routeThreadKey}`}
        error={threadError}
        errorClass={threadErrorClass}
        errorCode={threadErrorCode}
        onDismiss={() => {
          setThreadError(threadId, null);
          dismissThreadErrorBannerForSession(threadErrorBannerKey);
          setThreadErrorBannerDismissTick((tick) => tick + 1);
        }}
      />
    </div>
  );
}

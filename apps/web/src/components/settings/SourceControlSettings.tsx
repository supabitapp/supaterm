import { sourceControlInstallHintText } from "@supaterm/client-runtime/contract-labels";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { SettingsStatusPanel } from "./SettingsStatusPanel";
import { SettingsStatusRow } from "./SettingsStatusRow";
import { ExternalLinkIcon } from "@supaterm/icons";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import { useState, type ReactNode } from "react";
import { textDirection } from "../../textDirection";
import type { BackgroundActivitySettings } from "@supaterm/contracts/settings";
import type {
  SourceControlDiscoveryResult,
  SourceControlProviderAuth,
  SourceControlProviderDiscoveryItem,
  VcsDiscoveryItem,
} from "@supaterm/contracts/sourceControl";
import type { VcsDriverKind } from "@supaterm/contracts/vcs";
import {
  getBackgroundActivityBaseProfile,
  getBackgroundActivityPresetSettings,
  resolveServerBackgroundActivitySettings,
} from "@supaterm/shared/backgroundActivitySettings";

import {
  useManagedSettingDenial,
  useScopedSettings,
  useUpdateScopedSettings,
} from "./useScopedSettings";
import { ManagedControl } from "../ManagedPolicy";
import { useSettingsScope } from "./SettingsScopeContext";
import { ProjectDefaultsSettings } from "./ProjectDefaultsSettings";
import { useLiveRefresh } from "../../hooks/useLiveRefresh";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { Button, InlineButton } from "../ui/button";
import { Collapsible, CollapsibleContent } from "../ui/collapsible";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Skeleton } from "../ui/skeleton";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";

import { GitIcon, JujutsuIcon, type Icon } from "../Icons";
import { IssueTrackerSettings } from "./IssueTrackerSettings";
import { SourceControlHostSettings } from "./SourceControlHostSettings";
import { SourceControlAccountSettings } from "./SourceControlAccountSettings";
import { SourceControlTokenSettings } from "./SourceControlTokenSettings";
import { RedactedSensitiveText, type RevealControl } from "./RedactedSensitiveText";
import { SourceControlWritingSettingsSection } from "./SourceControlWritingSettings";
import {
  PolicyTooltip,
  SettingResetButton,
  SettingsPageContainer,
  SettingsSearchTarget,
  SettingsSection,
  useSettingsSearchTargetId,
} from "./settingsLayout";
import { useSearchableSetting, sourceControlHostSettingsSearchId } from "./settingsSearch";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import { sourceControlIcon } from "~/sourceControlPresentation";
import { T, useMessages, useGT, Var } from "gt-react";
import { type MessageResolver } from "../../i18n/messages";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const EMPTY_DISCOVERY_RESULT: SourceControlDiscoveryResult = {
  versionControlSystems: [],
  sourceControlProviders: [],
};

const VCS_ICONS: Partial<Record<VcsDriverKind, Icon>> = {
  git: GitIcon,
  jj: JujutsuIcon,
};

const GIT_FETCH_INTERVAL_STEP_SECONDS = 5;
type BackgroundActivityOverridePatch = Partial<{
  [K in keyof BackgroundActivitySettings["overrides"]]:
    | BackgroundActivitySettings["overrides"][K]
    | undefined;
}>;

function durationToSeconds(duration: Duration.Duration): number {
  return Math.round(Duration.toMillis(duration) / 1_000);
}

function normalizeFetchIntervalSeconds(value: number | null): number {
  if (value === null || !Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.round(value));
}

function backgroundActivityOverrideSettings(
  current: BackgroundActivitySettings,
  overrides: BackgroundActivityOverridePatch,
) {
  const nextOverrides: BackgroundActivityOverridePatch = {
    ...current.overrides,
    ...overrides,
  };
  for (const [key, value] of Object.entries(nextOverrides)) {
    if (value === undefined) {
      delete nextOverrides[key as keyof typeof nextOverrides];
    }
  }
  return {
    backgroundActivity: {
      schemaVersion: 1 as const,
      profile: "custom" as const,
      baseProfile: getBackgroundActivityBaseProfile(current),
      overrides: nextOverrides as BackgroundActivitySettings["overrides"],
    },
  };
}

function optionLabel(value: Option.Option<string>): string | null {
  return Option.getOrNull(value);
}

function isProviderDiscoveryItem(
  item: VcsDiscoveryItem | SourceControlProviderDiscoveryItem,
): item is SourceControlProviderDiscoveryItem {
  return "auth" in item;
}

function RedactedAccount(props: {
  readonly account: string | null;
  readonly reveal: RevealControl;
}) {
  const gt = useGT();
  return (
    <RedactedSensitiveText
      className="max-w-full wrap-anywhere"
      value={props.account}
      ariaLabel={gt`Toggle source control account visibility`}
      revealTooltip={gt`Click to reveal account`}
      hideTooltip={gt`Click to hide account`}
      control={props.reveal}
    />
  );
}

function itemStatusDot(item: VcsDiscoveryItem | SourceControlProviderDiscoveryItem): string {
  if (isProviderDiscoveryItem(item)) {
    return item.status === "available" && item.auth.status === "authenticated"
      ? "bg-success"
      : "bg-muted-foreground/35";
  }
  if (item.status !== "available") return "bg-warning";
  return "bg-success";
}

function itemMark(item: VcsDiscoveryItem | SourceControlProviderDiscoveryItem) {
  if (!isProviderDiscoveryItem(item)) {
    const Icon = VCS_ICONS[item.kind];
    return Icon ? { Icon } : null;
  }
  const host = sourceControlClients.find(item.kind);
  return host ? { Icon: sourceControlIcon(host) } : null;
}

const CODE_CHIP_CLASS = "rounded bg-muted px-1 py-px text-xs box-decoration-clone sm:text-2xs";
const HINT_CLASS =
  "text-pretty text-sm leading-relaxed text-muted-foreground wrap-anywhere sm:text-xs";
const HINT_TOKEN = /(`[^`]*`|https?:\/\/[^\s<>`]*[^\s<>`.,;:!?)])/;

function InstallHint({ text }: { readonly text: string }) {
  const parts = text.split("`").length % 2 === 0 ? [text] : text.split(HINT_TOKEN);
  return (
    <p className={HINT_CLASS}>
      {parts.map((part, index) =>
        index % 2 === 0 ? (
          part
        ) : part.startsWith("`") ? (
          // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
          <code key={index} dir="ltr" className={CODE_CHIP_CLASS}>
            {part.slice(1, -1)}
          </code>
        ) : (
          <InlineButton
            // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
            key={index}
            render={<a href={part} target="_blank" rel="noreferrer noopener" />}
          >
            {part.replace(/^https?:\/\//, "").replace(/\/$/, "")}
            <ExternalLinkIcon aria-hidden className="size-3" />
          </InlineButton>
        ),
      )}
    </p>
  );
}

function itemState({
  item,
  auth,
  authAccount,
  accountReveal,
}: {
  readonly item: VcsDiscoveryItem | SourceControlProviderDiscoveryItem;
  readonly auth: SourceControlProviderAuth | null;
  readonly authAccount: string | null;
  readonly accountReveal: RevealControl;
}) {
  if (item.status !== "available") {
    return (
      <span>
        <T>Not installed</T>
      </span>
    );
  }
  if (auth === null) {
    return (
      <span>
        <T>Installed</T>
      </span>
    );
  }
  if (auth.status === "authenticated") {
    const authDetail = optionLabel(auth.detail);
    return (
      <>
        <span>
          {authAccount ? (
            <T>
              Connected as{" "}
              <Var>
                <RedactedAccount account={authAccount} reveal={accountReveal} />
              </Var>
            </T>
          ) : (
            <T>Connected</T>
          )}
        </span>
        {authDetail ? <span>· {authDetail}</span> : null}
      </>
    );
  }
  if (auth.status === "unknown") {
    return (
      <span>
        <T>Status unknown</T>
      </span>
    );
  }
  if (item.executable && auth.accounts?.some((entry) => entry.authenticated)) {
    return (
      <span>
        {optionLabel(auth.detail) ?? (
          <T>
            Every <Var>{item.label}</Var> host is turned off.
          </T>
        )}
      </span>
    );
  }
  return (
    <span>
      <T>Signed out</T>
    </span>
  );
}

function itemHint({
  item,
  auth,
  hasSettings,
  resolve,
}: {
  readonly item: VcsDiscoveryItem | SourceControlProviderDiscoveryItem;
  readonly auth: SourceControlProviderAuth | null;
  readonly hasSettings: boolean;
  readonly resolve: MessageResolver;
}) {
  const installHint = sourceControlInstallHintText(item.installHint, resolve);
  if (item.status !== "available") return <InstallHint text={installHint} />;
  if (auth === null || auth.status === "authenticated") return null;
  if (auth.status === "unknown") {
    return <InstallHint text={optionLabel(auth.detail) ?? installHint} />;
  }
  if (!item.executable) return hasSettings ? null : <InstallHint text={installHint} />;
  if (auth.accounts?.some((entry) => entry.authenticated)) return null;
  return (
    <p className={HINT_CLASS}>
      <T>
        <Var>{item.label}</Var> is not authenticated on this server. Sign in or configure
        credentials using the{" "}
        <code className={CODE_CHIP_CLASS}>
          <Var>{item.executable}</Var>
        </code>{" "}
        tool on the server host to enable change request features.
      </T>
    </p>
  );
}

function DiscoveryItemRow({
  item,
  renderDetails,
}: {
  readonly item: VcsDiscoveryItem | SourceControlProviderDiscoveryItem;
  readonly renderDetails?: ((accountReveal: RevealControl) => ReactNode) | undefined;
}) {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const messages = useMessages();
  const version = optionLabel(item.version);
  const auth = isProviderDiscoveryItem(item) ? item.auth : null;
  const authAccount = auth ? optionLabel(auth.account) : null;
  // Kept as the account itself, so a different login starts hidden.
  const [revealedAccount, setRevealedAccount] = useState<string | null>(null);
  const accountReveal: RevealControl = {
    revealed: authAccount !== null && revealedAccount === authAccount,
    onRevealedChange: (revealed) => setRevealedAccount(revealed ? authAccount : null),
  };
  const [isExpanded, setIsExpanded] = useState(false);
  const details = renderDetails?.(accountReveal);
  const hasSettings = details !== undefined;
  const hint = itemHint({ item, auth, hasSettings, resolve: messages });
  const hasDetails = hasSettings || hint !== null;
  const searchTargetId = useSettingsSearchTargetId();

  const [expandedForSearchTargetId, setExpandedForSearchTargetId] = useState<string | null>(null);
  const searchTargetIdToExpand =
    (item.kind === "git" && searchTargetId === searchableSetting("git-fetch-interval").id) ||
    searchTargetId === sourceControlHostSettingsSearchId(item.kind)
      ? searchTargetId
      : null;
  if (searchTargetIdToExpand !== expandedForSearchTargetId) {
    setExpandedForSearchTargetId(searchTargetIdToExpand);
    if (searchTargetIdToExpand !== null) setIsExpanded(true);
  }

  const mark = itemMark(item);
  return (
    <Collapsible open={isExpanded} onOpenChange={setIsExpanded}>
      <SettingsStatusRow
        label={item.label}
        icon={mark ? <mark.Icon className="size-4.5 text-foreground/80" /> : null}
        dotClassName={itemStatusDot(item)}
        summary={itemState({ item, auth, authAccount, accountReveal })}
        toggleLabel={hasDetails ? gt`Toggle ${{ label: item.label }} details` : null}
      >
        {version ? (
          <code className="min-w-0 flex-1 basis-0 truncate text-xs text-muted-foreground">
            {version}
          </code>
        ) : null}
      </SettingsStatusRow>
      {hasDetails ? (
        <CollapsibleContent>
          <SettingsStatusPanel>
            {hint !== null && hasSettings ? <div className="pb-3">{hint}</div> : hint}
            {details}
          </SettingsStatusPanel>
        </CollapsibleContent>
      ) : null}
    </Collapsible>
  );
}

function GitFetchIntervalSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const resolvedBackgroundActivity = resolveServerBackgroundActivitySettings(settings);
  const automaticGitFetchIntervalSeconds = durationToSeconds(
    resolvedBackgroundActivity.automaticGitFetchInterval,
  );
  const defaultAutomaticGitFetchIntervalSeconds = durationToSeconds(
    getBackgroundActivityPresetSettings(
      getBackgroundActivityBaseProfile(settings.backgroundActivity),
    ).automaticGitFetchInterval,
  );
  const fetchIntervalDenial = useManagedSettingDenial(["backgroundActivity"]);
  const canResetFetchInterval =
    fetchIntervalDenial === undefined &&
    automaticGitFetchIntervalSeconds !== defaultAutomaticGitFetchIntervalSeconds;
  const setting = searchableSetting("git-fetch-interval");

  return (
    <SettingsSearchTarget id={setting.id} className="grid gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-0.5">
          <div className="flex min-w-0 items-center gap-1">
            <span className="text-base font-medium text-foreground sm:text-sm">
              {setting.title}
            </span>
            <PolicyTooltip>
              {gt`This interval is configured for Git only. The shared Background activity policy still decides whether Git refreshes may run when the timer fires. Custom intervals appear as Advanced in Maintenance settings.`}
            </PolicyTooltip>
            <span
              className={cn(
                "inline-flex size-5 shrink-0 items-center justify-center transition-opacity",
                canResetFetchInterval ? "opacity-100" : "pointer-events-none opacity-0",
              )}
              aria-hidden={!canResetFetchInterval}
            >
              {canResetFetchInterval ? (
                <SettingResetButton
                  label={gt({ context: "setting name in a reset button label" })`fetch interval`}
                  onClick={() =>
                    updateSettings(
                      backgroundActivityOverrideSettings(settings.backgroundActivity, {
                        automaticGitFetchInterval: undefined,
                      }),
                    )
                  }
                />
              ) : null}
            </span>
          </div>
          <p className="max-w-prose text-pretty text-sm leading-normal text-muted-foreground sm:text-xs">
            <T>
              Refresh remote branches in the background. Set to 0 to avoid automatic Git prompts.
            </T>
          </p>
        </div>
        <ManagedControl reason={fetchIntervalDenial}>
          <div className="flex shrink-0 items-center gap-2">
            <NumberField
              value={automaticGitFetchIntervalSeconds}
              min={0}
              step={GIT_FETCH_INTERVAL_STEP_SECONDS}
              size="sm"
              className="w-32"
              onValueChange={(value) =>
                updateSettings(
                  backgroundActivityOverrideSettings(settings.backgroundActivity, {
                    automaticGitFetchInterval: Duration.seconds(
                      normalizeFetchIntervalSeconds(value),
                    ),
                  }),
                )
              }
            >
              <NumberFieldGroup>
                <NumberFieldDecrement aria-label={gt`Decrease fetch interval`} />
                <NumberFieldInput aria-label={gt`Automatic Git fetch interval in seconds`} />
                <NumberFieldIncrement aria-label={gt`Increase fetch interval`} />
              </NumberFieldGroup>
            </NumberField>
            <span className="text-xs text-muted-foreground">
              <T>seconds</T>
            </span>
          </div>
        </ManagedControl>
      </div>
    </SettingsSearchTarget>
  );
}

function DiscoveryItemSkeleton() {
  return (
    <div aria-hidden className="flex items-start gap-2 px-3 py-2.5 sm:px-4">
      <Skeleton className="size-5 shrink-0" />
      <div className="flex h-11 min-w-0 flex-1 flex-col justify-center gap-2 sm:h-10">
        <Skeleton shape="pill" className="h-3.5 w-28 max-w-full" />
        <Skeleton shape="pill" className="h-3 w-2/3 max-w-xs" />
      </div>
    </div>
  );
}

function EmptySourceControlDiscovery({
  error,
  isPending,
  onScan,
}: {
  readonly error: string | null;
  readonly isPending: boolean;
  readonly onScan: () => void;
}) {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const hasError = error !== null;

  return (
    <SettingsSection id={searchableSetting("source-control").id} title={gt`Server environment`}>
      <Empty>
        <EmptyMedia variant="icon">
          <PullRequestGlyph.pullRequest />
        </EmptyMedia>
        <EmptyHeader>
          <EmptyTitle>
            {hasError ? gt`Could not scan the server environment` : gt`Nothing detected yet`}
          </EmptyTitle>
          <EmptyDescription>
            {hasError
              ? error
              : gt`Install Git on the server, add optional hosting integrations or credentials your workspace needs, then rescan.`}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button size="sm" variant="outline" onClick={onScan} disabled={isPending}>
            <RefreshIcon size="sm" refreshing={isPending} />
            <T>Scan</T>
          </Button>
        </EmptyContent>
      </Empty>
    </SettingsSection>
  );
}

export function SourceControlSettingsPanel() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const { scope, environment, connectedEnvironments, configPending } = useSettingsScope();

  const environmentId =
    environment?.connection.phase === "connected" ? environment.environmentId : null;
  const aggregate = scope.environmentIds.length !== 1 && connectedEnvironments.length > 1;
  const environmentSuffix =
    aggregate && environment ? (
      <>
        {" · "}
        <span dir={textDirection(environment.label)}>{environment.label}</span>
      </>
    ) : null;
  const discovery = useEnvironmentQuery(
    environmentId === null
      ? null
      : sourceControlEnvironment.discovery({
          environmentId,
          input: {},
        }),
  );
  const result = discovery.data ?? EMPTY_DISCOVERY_RESULT;
  const versionControlSystems = result.versionControlSystems.filter((item) => item.implemented);
  const hasVersionControlSystems = versionControlSystems.length > 0;
  const hasDiscoveryItems = hasVersionControlSystems || result.sourceControlProviders.length > 0;
  const isInitialScanPending = discovery.isPending && discovery.data === null;
  const handleScan = () => {
    discovery.refresh();
  };
  // A CLI login on the server host changes nothing the client reads, so returning to the window
  // asks again. Discovery runs every hosting CLI, too costly for a timer nobody asked for.
  useLiveRefresh(
    () => {
      if (!discovery.isPending) discovery.refresh();
    },
    {
      enabled: environmentId !== null,
      key: `source-control-discovery:${environmentId}`,
      intervalMs: null,
    },
  );
  const hostSettingsPanel = (
    item: SourceControlProviderDiscoveryItem,
    accountReveal: RevealControl,
  ) => {
    const definition = sourceControlClients.find(item.kind);
    if (!definition?.settings || environmentId === null) return undefined;
    const { credentials } = definition;
    if (credentials) {
      return (
        <SettingsSearchTarget id={sourceControlHostSettingsSearchId(item.kind)}>
          <div className="grid grid-cols-1 gap-6">
            <SourceControlTokenSettings
              key={`token-${environmentId}`}
              environmentId={environmentId}
              definition={definition}
              credentials={credentials}
              onSaved={handleScan}
            />
            <SourceControlAccountSettings
              key={environmentId}
              environmentId={environmentId}
              definition={definition}
              credentials={credentials}
              auth={item.auth}
              accountReveal={accountReveal}
              onSaved={handleScan}
            />
          </div>
        </SettingsSearchTarget>
      );
    }
    return (
      <SettingsSearchTarget id={sourceControlHostSettingsSearchId(item.kind)}>
        <SourceControlHostSettings
          // Drafts belong to one environment; switching must not carry them over.
          key={environmentId}
          environmentId={environmentId}
          definition={{ ...definition, settings: definition.settings }}
          onSaved={handleScan}
        />
      </SettingsSearchTarget>
    );
  };
  const scanButton = (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-xs"
          variant="ghost-muted"
          onClick={handleScan}
          disabled={discovery.isPending}
          aria-label={gt`Rescan server environment`}
        >
          <RefreshIcon refreshing={discovery.isPending} />
        </Button>
      }
      label={
        <>
          <T>Rescan Git and hosting integrations</T>
        </>
      }
    />
  );

  return (
    <SettingsPageContainer>
      <ProjectDefaultsSettings category="source-control" />
      <SourceControlWritingSettingsSection />
      {environmentId === null && !configPending ? (
        <SettingsSection id={searchableSetting("source-control").id} title={gt`Server environment`}>
          <p className="px-4 py-3 text-sm text-muted-foreground">
            <T>
              Connect an environment to inspect its version control tools and hosting integrations.
            </T>
          </p>
        </SettingsSection>
      ) : environmentId === null || isInitialScanPending ? (
        <>
          <SettingsSection
            id={environmentId === null ? searchableSetting("source-control").id : undefined}
            title={
              <>
                {gt`Version control`}
                {environmentSuffix}
              </>
            }
            headerAction={environmentId === null ? undefined : scanButton}
          >
            <DiscoveryItemSkeleton />
          </SettingsSection>
          <SettingsSection title={gt`Source control providers`}>
            {sourceControlClients.definitions.map(({ kind }) => (
              <DiscoveryItemSkeleton key={kind} />
            ))}
          </SettingsSection>
        </>
      ) : hasDiscoveryItems ? (
        <>
          {hasVersionControlSystems ? (
            <SettingsSection
              id={searchableSetting("source-control").id}
              title={
                <>
                  {gt`Version control`}
                  {environmentSuffix}
                </>
              }
              headerAction={scanButton}
            >
              {versionControlSystems.map((item) => (
                <DiscoveryItemRow
                  key={`vcs:${item.kind}`}
                  item={item}
                  renderDetails={
                    item.kind === "git" ? () => <GitFetchIntervalSettings /> : undefined
                  }
                />
              ))}
            </SettingsSection>
          ) : null}

          {result.sourceControlProviders.length > 0 ? (
            <SettingsSection
              id={hasVersionControlSystems ? undefined : searchableSetting("source-control").id}
              title={
                hasVersionControlSystems ? (
                  gt`Source control providers`
                ) : (
                  <>
                    {gt`Source control providers`}
                    {environmentSuffix}
                  </>
                )
              }
              headerAction={hasVersionControlSystems ? null : scanButton}
            >
              {result.sourceControlProviders.map((item) => (
                <DiscoveryItemRow
                  key={`provider:${item.kind}`}
                  item={item}
                  renderDetails={(accountReveal) => hostSettingsPanel(item, accountReveal)}
                />
              ))}
            </SettingsSection>
          ) : null}
        </>
      ) : (
        <EmptySourceControlDiscovery
          error={discovery.error}
          isPending={discovery.isPending}
          onScan={handleScan}
        />
      )}
      {environmentId === null ? null : (
        <IssueTrackerSettings key={environmentId} environmentId={environmentId} />
      )}
    </SettingsPageContainer>
  );
}

import { useAtomValue } from "@effect/atom-react";
import {
  CHATGPT_USAGE_URL,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  hasLimitBalances,
  limitPageWindows,
} from "@supaterm/shared/usageLimits";
import { collectExternalUsageLinks, collectLimitNotices } from "@supaterm/shared/usageLimitsCopy";
import { ExternalLinkIcon, GaugeIcon, TriangleAlertIcon } from "@supaterm/icons";
import { T, useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";
import * as Schema from "effect/Schema";
import { useLocalStorage, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { useNowMinuteMs } from "../../hooks/useNowMinute";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { environmentPresentations } from "../../state/presentation";
import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { OpenAI } from "../Icons";
import { Alert, AlertTitle } from "../ui/alert";
import { PageEmptyState } from "../PageEmptyState";
import { UsageAccessQuestion } from "./UsageAccessDialog";
import type { UsageAccessPrompt } from "@supaterm/client-runtime/state/usage-access";
import { HttpQuotaLedger } from "./HttpQuotaLedger";
import { UsageLimitRunway } from "./UsageLimitRunway";

const SHOW_OTHER_MODELS_KEY = "supaterm:usage-limits:show-other-models";

// A choice storage rejects still applies for this session.
const saveShowOtherModels = (show: boolean) =>
  writeLocalStorageValue(SHOW_OTHER_MODELS_KEY, show, false, Schema.Boolean, {
    keepRejected: true,
  });

type ExternalUsageLink = ReturnType<typeof collectExternalUsageLinks>[number];

function ExternalUsageMessage({ link }: { readonly link: ExternalUsageLink }) {
  return link.url === CHATGPT_USAGE_URL ? (
    <T>
      Supaterm cannot show limits for ChatGPT connections. View your usage in ChatGPT, or use a
      Codex CLI subscription login to see limits here.
    </T>
  ) : (
    (link.message ?? null)
  );
}

function ManageUsageButton({ link }: { readonly link: ExternalUsageLink }) {
  const gt = useGT();
  return (
    <Button
      variant="ghost-muted"
      size="xs"
      onClick={() => void ensureLocalApi().shell.openExternal(link.url)}
    >
      {gt`Manage usage`}
      <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
    </Button>
  );
}

export function UsageLimitsSection({
  now: refreshedAt,
  accessPrompts,
  emptyAction,
}: {
  readonly now: number;
  readonly accessPrompts: readonly UsageAccessPrompt[];
  readonly emptyAction?: ReactNode;
}) {
  const now = Math.max(refreshedAt, useNowMinuteMs());
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const [showOtherModels] = useLocalStorage(SHOW_OTHER_MODELS_KEY, false, Schema.Boolean);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const gt = useGT();
  const m = useMessages();

  const pools = collectLimitPools(collectLimitAccounts(presentations), now);
  const quotaSources = collectHttpQuotaSources(presentations);
  const externalLinks = collectExternalUsageLinks(presentations, m);
  const hasBalances = hasLimitBalances(pools, quotaSources);
  const prompts = hasBalances ? [] : accessPrompts;
  const notices = collectLimitNotices(presentations, m, prompts);
  const consumedSwitch = (
    <Label>
      {gt`Show usage consumed`}
      <Switch
        size="sm"
        hitArea="comfortable"
        checked={showUsed}
        onCheckedChange={(usageLimitsShowUsed) =>
          void updateClientSettings({ usageLimitsShowUsed })
        }
      />
    </Label>
  );
  return (
    <div className="flex min-w-0 flex-col gap-8">
      {pools.length === 0 && hasBalances ? consumedSwitch : null}
      {pools.length > 0 ? (
        <UsageLimitRunway
          pools={pools}
          now={now}
          showMachine={presentations.size > 1}
          showOtherModels={showOtherModels}
          aside={
            pools.some((pool) => limitPageWindows(pool, showOtherModels).hasOtherModels) ? (
              <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
                <Label>
                  {gt`Other models`}
                  <Switch
                    size="sm"
                    hitArea="comfortable"
                    checked={showOtherModels}
                    onCheckedChange={saveShowOtherModels}
                  />
                </Label>
                {consumedSwitch}
              </div>
            ) : (
              consumedSwitch
            )
          }
        />
      ) : null}
      {quotaSources.map((source) => (
        <HttpQuotaLedger key={source.key} source={source} now={now} />
      ))}
      {externalLinks.map((link) => (
        <section
          key={`${link.driver}:${link.url}`}
          className="flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {link.url === CHATGPT_USAGE_URL ? (
              <OpenAI className="size-5 shrink-0" aria-hidden="true" />
            ) : null}
            <div className="min-w-0 space-y-1">
              <h2 className="text-base font-semibold">{link.label}</h2>
              <p className="text-xs break-words text-muted-foreground">
                {link.accounts.join(", ")}
              </p>
              <p className="max-w-xl text-xs text-muted-foreground empty:hidden">
                <ExternalUsageMessage link={link} />
              </p>
            </div>
          </div>
          <ManageUsageButton link={link} />
        </section>
      ))}
      {prompts.length > 0 ? (
        <UsageAccessQuestion prompts={prompts} />
      ) : !hasBalances && externalLinks.length === 0 && notices.length === 0 ? (
        <div className="flex min-h-[min(44rem,calc(100dvh-14rem))] flex-col items-center justify-center py-8">
          <PageEmptyState
            icon={<GaugeIcon />}
            title={gt`No limits reported`}
            description={gt`Limits appear here once a provider reports them.`}
          >
            {emptyAction}
          </PageEmptyState>
        </div>
      ) : null}
      <LimitNotices notices={notices} />
    </div>
  );
}

function LimitNotices({ notices }: { readonly notices: readonly string[] }) {
  if (notices.length === 0) return null;
  return (
    <Alert variant="warning" controlAlignment="first-line">
      <TriangleAlertIcon />
      {notices.map((notice) => (
        <AlertTitle key={notice} className="break-words">
          {notice}
        </AlertTitle>
      ))}
    </Alert>
  );
}

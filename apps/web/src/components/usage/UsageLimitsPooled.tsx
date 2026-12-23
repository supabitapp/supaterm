import { useAtomValue } from "@effect/atom-react";
import {
  CHATGPT_USAGE_URL,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  hasLimitBalances,
} from "@supaterm/shared/usageLimits";
import { collectExternalUsageLinks, collectLimitNotices } from "@supaterm/shared/usageLimitsCopy";
import { ExternalLinkIcon, TriangleAlertIcon } from "@supaterm/icons";
import { T, useGT, useMessages } from "gt-react";
import { useNowMinuteMs } from "../../hooks/useNowMinute";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { environmentPresentations } from "../../state/presentation";
import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { OpenAI } from "../Icons";
import { Alert, AlertTitle } from "../ui/alert";
import { UsageAccessQuestion, type UsageAccessPrompt } from "./UsageAccessDialog";
import { HttpQuotaLedger } from "./HttpQuotaLedger";
import { UsageLimitRunway } from "./UsageLimitRunway";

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
}: {
  readonly now: number;
  readonly accessPrompts: readonly UsageAccessPrompt[];
}) {
  const now = Math.max(refreshedAt, useNowMinuteMs());
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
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
    <Label className="shrink-0 self-end @2xl/runway:mt-2 @2xl/runway:self-start">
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
          aside={consumedSwitch}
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
        <p className="text-sm text-muted-foreground">{gt`No limits reported.`}</p>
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

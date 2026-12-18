import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type SourceControlProviderAuth,
} from "@supaterm/contracts";
import { EyeIcon, EyeOffIcon } from "@supaterm/icons";
import { useState } from "react";
import * as Option from "effect/Option";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsSwitch } from "./SettingsSwitch";
import { groupHostAccounts, nextHostAccountChoices } from "./SourceControlAccountSettings.logic";
import {
  readHostCredentialSettings,
  type SourceControlDefinition,
  type SourceControlHostCredentials,
} from "@supaterm/client-runtime/source-control-clients";
import { redactedPlaceholder } from "./RedactedSensitiveText";
import { useEnvironmentScope } from "../../state/session";
import { T, useGT, Var } from "gt-react";

/** Sentinel select value for "follow the CLI's active login"; logins never contain spaces. */
const ACTIVE_ACCOUNT = "active cli account";

function RedactedLogin(props: {
  readonly account: string;
  readonly revealed: boolean;
  readonly label?: string;
  readonly onToggle?: () => void;
}) {
  const gt = useGT();
  const loginClassName = cn(
    "min-w-0 font-mono text-2xs",
    props.onToggle ? "wrap-anywhere" : "truncate",
  );
  const content = props.revealed ? (
    <span className={loginClassName}>{props.account}</span>
  ) : (
    <span className={loginClassName}>
      <span className="select-none blur-xs" aria-hidden>
        {redactedPlaceholder(props.account)}
      </span>
      <span className="sr-only">{props.label ?? gt`Hidden account`}</span>
    </span>
  );
  return props.onToggle ? (
    <button
      type="button"
      className="flex min-w-0 cursor-pointer rounded-sm text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      aria-label={
        props.revealed
          ? gt`Toggle source control account visibility: ${{ account: props.account }}`
          : gt`Toggle source control account visibility`
      }
      aria-pressed={props.revealed}
      onClick={props.onToggle}
    >
      {content}
    </button>
  ) : (
    content
  );
}

export function SourceControlAccountSettings({
  environmentId,
  definition,
  credentials,
  auth,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly definition: SourceControlDefinition;
  readonly credentials: SourceControlHostCredentials;
  readonly auth: SourceControlProviderAuth;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const { hosts, tokens } = useEnvironmentSettings(environmentId, (settings) =>
    readHostCredentialSettings(settings, definition.kind),
  );
  const { label } = definition;
  const { cliName } = credentials;
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: `save ${label} account settings`,
  });
  const [saving, setSaving] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const groups = groupHostAccounts(auth.accounts ?? [], [
    ...Object.keys(hosts),
    ...Object.keys(tokens),
    ...(Option.isSome(auth.host) ? [auth.host.value] : []),
  ]);

  const save = async (
    host: string,
    change: { readonly enabled?: boolean; readonly account?: string | null },
  ) => {
    setSaving(true);
    const result = await updateSettings({
      environmentId,
      input: {
        patch: {
          sourceControlHosts: {
            [definition.kind]: { hosts: nextHostAccountChoices(hosts, host, change) },
          },
        },
      },
    });
    setSaving(false);
    if (result._tag === "Success") onSaved();
  };

  if (groups.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        <T>
          Sign in with{" "}
          <code className="rounded bg-muted px-1 py-px text-2xs">
            <Var>{credentials.loginCommand}</Var>
          </code>{" "}
          on the server host, then rescan to choose accounts here.
        </T>
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
          <T>
            Choose which{" "}
            <code className="rounded bg-muted px-1 py-px text-2xs">
              <Var>{cliName}</Var>
            </code>{" "}
            login each <Var>{label}</Var> host uses, or turn a host off.
          </T>
        </p>
        <Button
          size="icon"
          variant="ghost-muted"
          onClick={() => setRevealed((current) => !current)}
          aria-label={revealed ? gt`Hide ${{ label }} accounts` : gt`Reveal ${{ label }} accounts`}
          aria-pressed={revealed}
        >
          {revealed ? <EyeOffIcon /> : <EyeIcon />}
        </Button>
      </div>
      {groups.map((group) => {
        const choice = hosts[group.host];
        const enabled = choice?.enabled ?? true;
        const stalePin =
          choice?.account !== undefined && !group.selectable.includes(choice.account);
        const pinned = choice?.account !== undefined && !stalePin ? choice.account : ACTIVE_ACCOUNT;
        const activeAccountLabel = (
          <span className="flex min-w-0 flex-wrap items-center gap-x-1">
            <span className="truncate">
              <T>
                Active <Var>{cliName}</Var> account
              </T>
            </span>
            {group.activeAccount ? (
              <span className="flex min-w-0 items-center">
                (<RedactedLogin revealed={revealed} account={group.activeAccount} />)
              </span>
            ) : null}
          </span>
        );
        return (
          <div key={group.host} className="grid grid-cols-1 gap-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <span className="text-xs font-medium text-foreground wrap-anywhere">
                  {group.host}
                </span>
                {group.selectable.length === 1 && group.selectable[0] !== undefined ? (
                  <p className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
                    <span>
                      <T>Signed in as</T>
                    </span>
                    <RedactedLogin
                      revealed={revealed}
                      account={group.selectable[0]}
                      onToggle={() => setRevealed((current) => !current)}
                    />
                  </p>
                ) : null}
              </div>
              <SettingsSwitch
                checked={enabled}
                disabled={saving || !canWriteSettings}
                aria-label={gt`Use ${{ label }} on ${{ host: group.host }}`}
                onCheckedChange={(checked) => void save(group.host, { enabled: checked })}
              />
            </div>
            {group.selectable.length > 1 ? (
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <span className="text-xs text-muted-foreground">
                  <T>Account</T>
                </span>
                <div className="min-w-0 sm:w-72">
                  <Select
                    value={pinned}
                    disabled={saving || !enabled || !canWriteSettings}
                    onValueChange={(value) => {
                      if (typeof value !== "string") return;
                      void save(group.host, {
                        account: value === ACTIVE_ACCOUNT ? null : value,
                      });
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={gt`${{ label }} account for ${{ host: group.host }}`}
                    >
                      <SelectValue>
                        {(value: string) =>
                          value === ACTIVE_ACCOUNT ? (
                            activeAccountLabel
                          ) : (
                            <RedactedLogin revealed={revealed} account={value} />
                          )
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      <SelectItem value={ACTIVE_ACCOUNT}>{activeAccountLabel}</SelectItem>
                      {group.selectable.map((account, index) => (
                        <SelectItem key={account} value={account}>
                          <RedactedLogin
                            revealed={revealed}
                            account={account}
                            label={gt`Account ${{ number: index + 1 }}`}
                          />
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              </div>
            ) : null}
            {stalePin ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <p className="flex-1 basis-56 text-xs text-warning">
                  <T>
                    The chosen login is no longer signed in, so the active <Var>{cliName}</Var>{" "}
                    login is used.
                  </T>
                </p>
                <Button
                  size="xs-multiline"
                  variant="outline"
                  disabled={saving || !canWriteSettings}
                  onClick={() => void save(group.host, { account: null })}
                >
                  <T>Use active login</T>
                </Button>
              </div>
            ) : null}
            {group.broken.map((entry) => (
              <p
                key={entry.account}
                className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground wrap-anywhere"
              >
                <RedactedLogin
                  revealed={revealed}
                  account={entry.account}
                  onToggle={() => setRevealed((current) => !current)}
                />
                <span>
                  <T>
                    can't be used:{" "}
                    <Var>
                      {entry.error ?? gt`${{ cli: cliName }} reports this login as invalid.`}
                    </Var>
                  </T>
                </span>
              </p>
            ))}
            {group.environmentVariable ? (
              <p className="text-xs text-warning">
                <T>
                  <Var>{group.environmentVariable}</Var> is set on the server, so it overrides the
                  account chosen here until it is unset.
                </T>
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

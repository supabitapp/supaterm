import {
  ACP_REGISTRY_SEARCH_QUERY_MAX_LENGTH,
  type AcpRegistryPrepareResult,
  type AcpRegistrySearchAgent,
} from "@supaterm/contracts/acpRegistry";
import { AuthProvidersManageScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  type ProviderInstanceConfig,
  ProviderDriverKind,
} from "@supaterm/contracts/providerInstance";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  acpRegistrySearchInput,
  isConfiguredAcpRegistryAgent,
  isFirstClassAcpAgent,
} from "@supaterm/client-runtime/acp-agents";
import { ChevronRightIcon, ExternalLinkIcon } from "@supaterm/icons";
import { type M, msg, T, useGT, useMessages, Var, plural, part } from "gt-react";
import { type FormEvent, type Ref, useState } from "react";

import { useDeadlinePassed } from "../../hooks/useDeadline";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { cn } from "../../lib/utils";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { SearchField } from "../ui/search-field";
import { Spinner } from "../ui/spinner";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

function errorMessage(error: unknown, m: M): string {
  return error instanceof Error && error.message.trim()
    ? error.message
    : m(msg("The agent could not be downloaded. Try again."));
}

const ACP_REGISTRY_SEARCH_DEBOUNCE_MS = 300;

function applyAcpRegistryPrepareResult(
  agent: AcpRegistrySearchAgent,
  prepared: AcpRegistryPrepareResult,
): AcpRegistrySearchAgent {
  return {
    ...agent,
    id: prepared.agentId,
    version: prepared.version,
    distribution: prepared.distribution,
  };
}

/**
 * Registry search and agent preparation. Owned by the dialog, which needs the
 * loading and preparing state for its layout and navigation, and rendered by
 * AcpRegistrySearchStep. Pass `enabled: false` while the step is hidden so the
 * search is not kept subscribed.
 */
export function useAcpRegistrySearch(environmentId: EnvironmentId, enabled: boolean) {
  const [input, setInput] = useState<{
    readonly text: string;
    readonly submitted: string;
    readonly typedAt: number | null;
  }>({ text: "", submitted: "", typedAt: null });
  const typingSettled = useDeadlinePassed(
    input.typedAt === null ? null : input.typedAt + ACP_REGISTRY_SEARCH_DEBOUNCE_MS,
  );
  const submittedQuery = typingSettled ? input.text.trim() : input.submitted;
  const [preparingId, setPreparingId] = useState<string | null>(null);
  const [prepareError, setPrepareError] = useState<{
    readonly agentId: string;
    readonly message: string;
  } | null>(null);
  const m = useMessages();
  const search = useEnvironmentQuery(
    enabled
      ? serverEnvironment.searchAcpRegistry({
          environmentId,
          input: acpRegistrySearchInput(submittedQuery),
        })
      : null,
    m,
  );
  const prepareAgent = useAtomCommand(serverEnvironment.prepareAcpRegistryAgent, {
    reportFailure: false,
  });

  return {
    query: input.text,
    search,
    preparingId,
    prepareError,
    type: (text: string) => {
      setPrepareError(null);
      setInput({
        text: text.slice(0, ACP_REGISTRY_SEARCH_QUERY_MAX_LENGTH),
        submitted: submittedQuery,
        typedAt: Date.now(),
      });
    },
    submit: () => {
      const trimmed = input.text.trim();
      setPrepareError(null);
      setInput({ text: trimmed, submitted: trimmed, typedAt: null });
      if (trimmed === submittedQuery) search.refresh();
    },
    prepare: async (
      agent: AcpRegistrySearchAgent,
      onPrepared: (agent: AcpRegistrySearchAgent) => void,
    ) => {
      if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
      setPrepareError(null);
      setPreparingId(agent.id);
      const result = await prepareAgent({ environmentId, input: { agentId: agent.id } });
      setPreparingId(null);
      if (result._tag === "Success") {
        onPrepared(applyAcpRegistryPrepareResult(agent, result.value));
        return;
      }
      if (!isAtomCommandInterrupted(result)) {
        setPrepareError({
          agentId: agent.id,
          message: errorMessage(squashAtomCommandFailure(result), m),
        });
      }
    },
  };
}

export type AcpRegistrySearch = ReturnType<typeof useAcpRegistrySearch>;

interface AcpRegistrySearchStepProps {
  readonly environmentId: EnvironmentId;
  readonly registry: AcpRegistrySearch;
  readonly providerInstances: Readonly<Record<string, ProviderInstanceConfig>>;
  readonly onPrepared: (agent: AcpRegistrySearchAgent) => void;
  readonly onManualConfiguration: () => void;
  readonly searchInputRef?: Ref<HTMLInputElement>;
}

export function AcpRegistrySearchStep({
  environmentId,
  registry,
  providerInstances,
  onPrepared,
  onManualConfiguration,
  searchInputRef,
}: AcpRegistrySearchStepProps) {
  const gt = useGT();
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const { query, search, preparingId, prepareError } = registry;

  const handleSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    registry.submit();
  };

  const handlePrepare = (agent: AcpRegistrySearchAgent) => {
    void registry.prepare(agent, onPrepared);
  };

  const results = search.data?.agents.filter((agent) => !isFirstClassAcpAgent(agent)) ?? null;
  const isInitialSearch = search.isPending && results === null;
  const isRefreshing = search.isPending && results !== null;
  const resultCount = results?.length ?? 0;

  return (
    <section className="grid grid-cols-1 gap-3" aria-labelledby="acp-registry-search-heading">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-foreground" id="acp-registry-search-heading">
            <T>More agents</T>
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            <T>Agents from the ACP Registry, an open list of coding agents.</T>
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={preparingId !== null}
          onClick={onManualConfiguration}
        >
          <T>Enter a registry ID</T>
        </Button>
      </div>

      <form onSubmit={handleSearch}>
        <SearchField
          ref={searchInputRef}
          label={gt`Search ACP Registry`}
          maxLength={ACP_REGISTRY_SEARCH_QUERY_MAX_LENGTH}
          disabled={preparingId !== null}
          onValueChange={registry.type}
          placeholder={gt`Search agents…`}
          size="sm"
          value={query}
        />
      </form>

      <div className="sr-only" role="status">
        {isInitialSearch
          ? gt`Searching the ACP Registry.`
          : isRefreshing
            ? gt`Refreshing ACP Registry results.`
            : results
              ? gt`${plural(
                  { count: resultCount },
                  {
                    one: part`${{ count: resultCount }} compatible agent found.`,
                    other: part`${{ count: resultCount }} compatible agents found.`,
                  },
                )}`
              : ""}
      </div>

      {/* One height for every state, so the dialog doesn't resize while someone types. */}
      <div className="-mx-2 flex h-[min(20rem,40dvh)] flex-col gap-3">
        {search.error ? (
          <div className="px-2">
            <Alert variant="error" role="status" aria-live="polite">
              <AlertDescription>{search.error}</AlertDescription>
              <AlertAction>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={search.isPending}
                  onClick={search.refresh}
                >
                  <T>Try again</T>
                </Button>
              </AlertAction>
            </Alert>
          </div>
        ) : null}

        {isInitialSearch ? (
          <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
            <Spinner aria-hidden size="sm" />
            <T>Loading agents…</T>
          </div>
        ) : null}

        {results ? (
          results.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center px-4 text-center">
              <p className="text-sm font-medium">
                <T>No compatible agents found</T>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                <T>Try a broader search.</T>
              </p>
            </div>
          ) : (
            <ScrollArea scrollFade observeContent className="flex-1">
              {results.map((agent) => (
                <AcpRegistryAgentRow
                  agent={agent}
                  alreadyAdded={isConfiguredAcpRegistryAgent(providerInstances, agent.id)}
                  canAdd={canManageProviders && preparingId === null}
                  error={prepareError?.agentId === agent.id ? prepareError.message : null}
                  isPreparing={preparingId === agent.id}
                  key={agent.id}
                  onChoose={handlePrepare}
                />
              ))}
            </ScrollArea>
          )
        ) : null}
      </div>
    </section>
  );
}

function AcpRegistryAgentRow({
  agent,
  alreadyAdded,
  canAdd,
  error,
  isPreparing,
  onChoose,
}: {
  readonly agent: AcpRegistrySearchAgent;
  readonly alreadyAdded: boolean;
  readonly canAdd: boolean;
  readonly error: string | null;
  readonly isPreparing: boolean;
  readonly onChoose: (agent: AcpRegistrySearchAgent) => void;
}) {
  const gt = useGT();
  const progressLabel = agent.distribution === "binary" ? gt`Downloading…` : gt`Preparing…`;
  const aboutUrl = agent.website || agent.repository;
  return (
    <article
      className={cn(
        "relative rounded-lg py-2 ps-2 pe-3",
        canAdd && !alreadyAdded && "hover:bg-muted dark:hover:bg-white/5",
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <ProviderInstanceIcon
          driverKind={ProviderDriverKind.make("acpRegistry")}
          displayName={agent.name}
          acpRegistryAgentId={agent.id}
          acpRegistryIconUrl={agent.icon ?? undefined}
          iconClassName="size-5 rounded-md text-muted-foreground"
        />
        <div className="min-w-0 flex-1">
          <h4 dir="auto" className="truncate text-sm font-medium text-foreground">
            {alreadyAdded ? (
              agent.name
            ) : (
              // Stretched over the row, so all of it chooses the agent except the link.
              <button
                type="button"
                aria-label={
                  isPreparing
                    ? agent.distribution === "binary"
                      ? gt`Downloading ${{ name: agent.name }}`
                      : gt`Preparing ${{ name: agent.name }}`
                    : gt({ context: "verb, adds an agent" })`Choose ${{ name: agent.name }}`
                }
                disabled={!canAdd}
                onClick={() => onChoose(agent)}
                className="cursor-pointer outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring disabled:cursor-default"
              >
                {agent.name}
              </button>
            )}
          </h4>
          {agent.description ? (
            <p dir="auto" className="truncate text-xs text-muted-foreground">
              {agent.description}
            </p>
          ) : null}
        </div>
        {isPreparing ? (
          <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Spinner aria-hidden size="sm" />
            {progressLabel}
          </span>
        ) : alreadyAdded ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            {gt({ context: "provider is already set up" })`Added`}
          </span>
        ) : null}
        {aboutUrl ? (
          <div className="relative z-10 shrink-0">
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="ghost-muted"
                  aria-label={gt`About ${{ name: agent.name }}`}
                  render={<a href={aboutUrl} target="_blank" rel="noreferrer" />}
                >
                  <ExternalLinkIcon />
                </Button>
              }
              label={
                <T>
                  About <Var>{agent.name}</Var>
                </T>
              }
            />
          </div>
        ) : null}
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground",
            (alreadyAdded || isPreparing) && "invisible",
          )}
        />
      </div>
      {error ? (
        <p role="alert" className="relative z-10 mt-1 ms-8 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </article>
  );
}

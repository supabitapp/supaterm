import {
  thrownErrorMessage,
  MarkedText,
  translatableMessage,
} from "@supaterm/client-runtime/errors";
import { ChevronRightIcon, ExternalLinkIcon, SearchIcon } from "@supaterm/icons";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Atom from "effect/reactivity/Atom";
import { getMessages, msg, T, useGT, useMessages, plural, part } from "gt-react";
import { useState } from "react";

import {
  decodeThirdPartyLicenseManifest,
  filterThirdPartyLicenseEntries,
  formatLicenseBundles,
  thirdPartyLicenseEntryKey,
  type ThirdPartyLicenseEntry,
} from "@supaterm/shared/thirdPartyLicenses";

import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

class LicenseManifestLoadError extends Schema.TaggedError<LicenseManifestLoadError>()(
  "LicenseManifestLoadError",
  { message: Schema.String, i18nMessage: Schema.optionalKey(MarkedText) },
) {}

// Not keepAlive: a failed load must not stick for the session, so each visit to the page loads
// the manifest again (a static asset the HTTP cache serves).
const licenseManifestAtom = Atom.make(
  Effect.gen(function* () {
    const m = yield* Effect.promise(() => getMessages());
    const response = yield* HttpClient.get(
      `${import.meta.env.BASE_URL.replace(/\/$/, "")}/third-party-licenses.json`,
    );
    if (response.status < 200 || response.status >= 300) {
      return yield* new LicenseManifestLoadError({
        message: m(
          msg`The license manifest request failed with status ${{ status: String(response.status) }}.`,
        ),
      });
    }
    const body = yield* response.json;
    return yield* Effect.try({
      try: () => decodeThirdPartyLicenseManifest(body, m),
      catch: (error) =>
        new LicenseManifestLoadError({
          message:
            error instanceof Error
              ? (thrownErrorMessage(error, m) ?? error.message)
              : m(msg("The license manifest could not load.")),
        }),
    });
  }).pipe(
    Effect.catchTags({
      HttpClientError: (error) =>
        Effect.fail(new LicenseManifestLoadError({ message: error.message })),
    }),
    Effect.timeoutOrElse({
      duration: "30 seconds",
      orElse: () =>
        Effect.fail(
          new LicenseManifestLoadError({
            ...translatableMessage(msg("The license manifest took too long to load.")),
          }),
        ),
    }),
    Effect.provide(FetchHttpClient.layer),
  ),
).pipe(Atom.withLabel("settings:open-source-licenses"));

function LicenseNoticeRow({
  entry,
  open,
  onOpenChange,
}: {
  readonly entry: ThirdPartyLicenseEntry;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <article>
        <div className="flex items-center hover:bg-muted/35">
          <CollapsibleTrigger className="group flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-md py-2 ps-3 pe-2 text-start outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:min-h-9 sm:ps-4">
            <ChevronRightIcon
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-data-panel-open:rotate-90 motion-reduce:transition-none"
            />
            <span className="min-w-0 flex-1 text-xs text-muted-foreground wrap-anywhere @lg:flex @lg:flex-wrap @lg:items-baseline @lg:justify-between @lg:gap-x-4">
              <span className="@max-lg:contents">
                <span className="text-sm font-medium text-foreground @max-lg:block">
                  {entry.name}
                </span>{" "}
                {entry.version ? (
                  <code className="inline-block max-w-full @max-lg:me-1 @lg:ms-1">
                    {entry.version}
                  </code>
                ) : null}
              </span>{" "}
              <span>
                {entry.license} · {formatLicenseBundles(entry.bundles, messages)}
              </span>
            </span>
          </CollapsibleTrigger>
          {entry.sourceUrl ? (
            <Button
              aria-label={gt`View project source for ${{ name: entry.name }}`}
              className="me-1.5 sm:me-3"
              render={<a href={entry.sourceUrl} rel="noreferrer noopener" target="_blank" />}
              size="icon-sm"
              title={gt`Project source`}
              variant="ghost-muted"
            >
              <ExternalLinkIcon aria-hidden className="size-3.5" />
            </Button>
          ) : null}
        </div>
        <CollapsiblePanel>
          {open ? (
            <div className="pt-1 pe-3 pb-4 ps-9 sm:px-10">
              <pre className="max-w-[76ch] whitespace-pre-wrap break-words font-mono text-xs/5 text-foreground/80">
                {entry.noticeText}
              </pre>
            </div>
          ) : null}
        </CollapsiblePanel>
      </article>
    </Collapsible>
  );
}

function LicenseCount({
  filteredCount,
  totalCount,
}: {
  filteredCount: number;
  totalCount: number;
}) {
  const gt = useGT();
  return (
    <p className="whitespace-nowrap text-xs font-normal text-muted-foreground tabular-nums">
      {filteredCount === totalCount
        ? gt`${plural(
            { count: totalCount },
            {
              one: part`${{ count: totalCount }} notices`,
              other: part`${{ count: totalCount }} notices`,
            },
          )}`
        : gt`${{ filtered: String(filteredCount) }} of ${{ total: String(totalCount) }}`}
    </p>
  );
}

function LicenseHeaderAction({
  query,
  onQueryChange,
  searchOpen,
  onSearchOpenChange,
  filteredCount,
  totalCount,
}: {
  query: string;
  onQueryChange: (value: string) => void;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
  filteredCount: number;
  totalCount: number;
}) {
  const gt = useGT();
  if (!searchOpen) {
    return (
      <div className="-me-2 flex items-center sm:-me-1 sm:gap-1">
        <LicenseCount filteredCount={filteredCount} totalCount={totalCount} />
        <SharedTooltipTrigger
          render={
            <Button
              aria-label={gt`Search open-source licenses`}
              onClick={() => onSearchOpenChange(true)}
              size="icon-sm"
              type="button"
              variant="ghost-muted"
            >
              <SearchIcon aria-hidden />
            </Button>
          }
          label={
            <>
              <T>Search licenses</T>
            </>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <div className="hidden sm:block">
        <LicenseCount filteredCount={filteredCount} totalCount={totalCount} />
      </div>
      <InputGroup className="w-44 sm:w-56">
        <InputGroupAddon>
          <SearchIcon aria-hidden className="size-3" />
        </InputGroupAddon>
        <InputGroupInput
          aria-label={gt`Search open-source licenses`}
          autoFocus
          onBlur={() => {
            if (query.length === 0) onSearchOpenChange(false);
          }}
          onChange={(event) => onQueryChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            // Unmounting the focused input lets the dialog move focus to a control whose
            // tooltip would swallow the next Esc; the surface keeps Esc closing Settings.
            event.currentTarget.closest<HTMLElement>("[data-app-modal]")?.focus();
            onQueryChange("");
            onSearchOpenChange(false);
          }}
          placeholder={gt`Search licenses`}
          size="sm"
          type="search"
          value={query}
        />
      </InputGroup>
    </div>
  );
}

function LicenseManifestError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3 px-3 py-5 sm:px-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-medium text-foreground">
          <T>Open-source notices are unavailable</T>
        </h3>
        <p className="max-w-[70ch] text-pretty text-xs leading-normal text-muted-foreground/80">
          {message}
        </p>
      </div>
      <Button type="button" size="xs" variant="outline" onClick={onRetry}>
        <T>Try again</T>
      </Button>
    </div>
  );
}

export function OpenSourceLicensesPanel() {
  const gt = useGT();
  const messages = useMessages();
  const result = useAtomValue(licenseManifestAtom);
  const retry = useAtomRefresh(licenseManifestAtom);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [openEntryKey, setOpenEntryKey] = useState<string | null>(null);
  const manifest = result._tag === "Success" ? result.value : null;
  const entries = manifest?.entries ?? [];
  const filteredEntries = filterThirdPartyLicenseEntries(entries, query, messages);
  const errorMessage =
    result._tag === "Failure" && !result.waiting
      ? Option.match(Cause.findErrorOption(result.cause), {
          onNone: () => gt`The license manifest could not load.`,
          onSome: (error) => thrownErrorMessage(error, messages) ?? error.message,
        })
      : null;

  return (
    <SettingsPageContainer>
      <SettingsSection
        title={gt`Third-party notices`}
        headerAction={
          manifest ? (
            <LicenseHeaderAction
              query={query}
              onQueryChange={setQuery}
              searchOpen={searchOpen}
              onSearchOpenChange={setSearchOpen}
              filteredCount={filteredEntries.length}
              totalCount={entries.length}
            />
          ) : null
        }
      >
        {manifest ? (
          <div className="@container divide-y divide-border/50 text-sm">
            {filteredEntries.length > 0 ? (
              filteredEntries.map((entry) => {
                const entryKey = thirdPartyLicenseEntryKey(entry);
                return (
                  <LicenseNoticeRow
                    key={entryKey}
                    entry={entry}
                    open={openEntryKey === entryKey}
                    onOpenChange={(open) => setOpenEntryKey(open ? entryKey : null)}
                  />
                );
              })
            ) : (
              <p
                role="status"
                className="px-3 py-8 text-center text-sm/6 text-muted-foreground sm:px-4"
              >
                <T>No licenses match that search.</T>
              </p>
            )}
          </div>
        ) : errorMessage !== null ? (
          <LicenseManifestError message={errorMessage} onRetry={retry} />
        ) : (
          <p role="status" className="px-3 py-5 text-sm/6 text-muted-foreground sm:px-4">
            <T>Loading open-source notices…</T>
          </p>
        )}
      </SettingsSection>
    </SettingsPageContainer>
  );
}

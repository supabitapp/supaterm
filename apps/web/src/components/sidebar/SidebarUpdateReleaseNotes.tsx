import type { DesktopBridge, DesktopUpdateState } from "@supaterm/contracts/ipc";
import { ChevronRightIcon, ExternalLinkIcon, FileTextIcon } from "@supaterm/icons";

import {
  getDesktopUpdateCardTitle,
  getDesktopUpdateDownloadedVersion,
  getDesktopUpdateReleaseHistoryUrl,
  getDesktopUpdateReleasesBehindLabel,
  getDesktopUpdateReleaseUrl,
} from "../desktopUpdate.logic";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { cn } from "../../lib/utils";
import { formatRelativeTimeLabel } from "@supaterm/client-runtime/relative-time";
import { openDesktopUpdateReleaseNotes } from "../desktopUpdate.toast";
import { msg, T, useGT, useMessages, Var, plural, part } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";

type DesktopUpdateShell = Pick<DesktopBridge, "openExternal">;

function keyReleaseNoteItems(items: ReadonlyArray<string>) {
  const occurrences = new Map<string, number>();
  return items.map((item) => {
    const occurrence = occurrences.get(item) ?? 0;
    occurrences.set(item, occurrence + 1);
    return { item, key: JSON.stringify([item, occurrence]) };
  });
}

/** Feed times read "3h ago"; build days from a prerelease version read "today" or "2d ago". */
function formatReleaseAge(releasedAt: string, resolve: MessageResolver): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(releasedAt);
  if (!day) return formatRelativeTimeLabel(releasedAt, resolve);
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = Math.round(
    (today - Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]))) / 86_400_000,
  );
  return days <= 0 ? resolve(msg("today")) : resolve(msg`${{ days }}d ago`);
}

function ReleaseLink({
  children,
  releaseUrl,
  shell,
}: {
  readonly children: string;
  readonly releaseUrl: string;
  readonly shell: DesktopUpdateShell | undefined;
}) {
  return (
    <a
      className="mt-1 inline-flex items-center gap-1 rounded-sm text-xs leading-5 text-muted-foreground underline-offset-2 outline-none transition-colors hover:text-foreground hover:underline focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      href={releaseUrl}
      onClick={(event) => {
        event.preventDefault();
        void openDesktopUpdateReleaseNotes(shell, releaseUrl);
      }}
    >
      {children}
      <ExternalLinkIcon aria-hidden className="size-3 shrink-0" />
    </a>
  );
}

interface ReleaseNotesProps {
  readonly shell: DesktopUpdateShell | undefined;
  readonly state: DesktopUpdateState;
}

export function UpdateReleaseNotesDisclosure({ shell, state }: ReleaseNotesProps) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex min-h-10 w-full items-center gap-2 rounded-lg px-2 text-start text-sm font-medium outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11">
        <FileTextIcon
          className="size-4.5 shrink-0 text-icon-muted max-[360px]:hidden"
          aria-hidden
        />
        <span className="me-auto">
          <T>What's changed</T>
        </span>
        {state.releasesBehind ? (
          <span className="text-end text-xs font-normal text-muted-foreground tabular-nums">
            {getDesktopUpdateReleasesBehindLabel(state.releasesBehind, messages)}
          </span>
        ) : null}
        <ChevronRightIcon
          className="size-4 shrink-0 text-icon-muted transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none rtl:-scale-x-100"
          aria-hidden
        />
      </CollapsibleTrigger>
      <CollapsiblePanel animate={false}>
        <section aria-label={gt`Update release notes`} className="px-2 pt-3 pb-1">
          <ReleaseHistory shell={shell} state={state} timeline />
        </section>
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function SidebarUpdateReleaseNotes({
  embedded = false,
  shell,
  state,
}: ReleaseNotesProps & { readonly embedded?: boolean }) {
  const messages = useMessages();
  const version = getDesktopUpdateDownloadedVersion(state);
  const releasedAt = state.releaseNotes.find(
    (releaseNote) => releaseNote.version === version,
  )?.releasedAt;

  return (
    <div
      className={cn(
        "flex min-h-0 flex-col text-left text-pretty",
        !embedded &&
          "max-h-[calc(var(--available-height)-0.5rem)] w-fit max-w-[min(24rem,calc(100vw-2rem))]",
      )}
    >
      <div className={cn("shrink-0", !embedded && "px-1")}>
        <div className="text-sm leading-5 font-medium">
          {getDesktopUpdateCardTitle(state, messages)}
        </div>
        {version ? (
          <div className="mt-0.5 text-xs leading-4 text-muted-foreground">
            {releasedAt ? `${version} · ${formatReleaseAge(releasedAt, messages)}` : version}
          </div>
        ) : null}
        {state.releasesBehind ? (
          <div className="mt-0.5 text-xs leading-4 text-muted-foreground tabular-nums">
            {getDesktopUpdateReleasesBehindLabel(state.releasesBehind, messages)}
          </div>
        ) : null}
      </div>
      <div
        className={cn(
          "pt-3 pb-1",
          !embedded && "min-h-0 max-h-[min(28rem,calc(100vh-6rem))] overflow-y-auto px-1",
        )}
      >
        <ReleaseHistory shell={shell} state={state} />
      </div>
    </div>
  );
}

function ReleaseHistory({
  shell,
  state,
  timeline = false,
}: ReleaseNotesProps & { readonly timeline?: boolean }) {
  const gt = useGT();
  const messages = useMessages();
  const version = getDesktopUpdateDownloadedVersion(state);
  return (
    <>
      {state.releaseNotes.map((releaseNote, index) => {
        const releaseUrl = getDesktopUpdateReleaseUrl(releaseNote.version);
        const omittedItemCount = Math.max(0, releaseNote.totalItems - releaseNote.items.length);
        const hasIntro = releaseNote.intro !== undefined;
        const linkLabel =
          releaseNote.stats ??
          (hasIntro || omittedItemCount === 0
            ? gt`View release on GitHub`
            : gt`${plural({ count: omittedItemCount }, { one: part`${{ count: omittedItemCount }} more change on GitHub`, other: part`${{ count: omittedItemCount }} more changes on GitHub` })}`);

        const age = releaseNote.releasedAt
          ? formatReleaseAge(releaseNote.releasedAt, messages)
          : null;
        const current = releaseNote.version === version;
        return (
          <section
            key={releaseNote.version}
            className={timeline ? "relative ms-2 ps-4.5 pb-4 last-of-type:pb-0" : "not-first:mt-4"}
          >
            {timeline ? (
              <h3 className="mb-1 flex items-baseline justify-between gap-2 text-xs leading-4 font-medium">
                {index < state.releaseNotes.length - 1 ? (
                  <span aria-hidden className="absolute start-0 top-2 -bottom-2 border-s" />
                ) : null}
                <span
                  aria-hidden
                  className={cn(
                    "absolute -start-0.75 top-1.25 size-1.5 rounded-full",
                    current ? "bg-foreground" : "bg-muted-foreground",
                  )}
                />
                <span className="wrap-anywhere">
                  {current ? getDesktopUpdateCardTitle(state, messages) : releaseNote.version}
                </span>
                {age ? (
                  <span className="shrink-0 font-normal text-muted-foreground tabular-nums">
                    {age}
                  </span>
                ) : null}
              </h3>
            ) : hasIntro ? (
              !current && (
                <h3 className="mb-1 text-xs leading-4 font-medium text-muted-foreground">
                  {age ? `${releaseNote.version} · ${age}` : releaseNote.version}
                </h3>
              )
            ) : (
              <h3 className="text-foreground text-xs leading-4 font-semibold">
                {index === 0 ? (
                  <T>What's changed</T>
                ) : (
                  <T>
                    Changes in <Var>{releaseNote.version}</Var>
                  </T>
                )}
              </h3>
            )}
            {hasIntro ? (
              <p className="wrap-anywhere text-xs leading-5 text-popover-foreground">
                {releaseNote.intro}
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5 pl-4 text-xs leading-5 text-popover-foreground/90">
                {keyReleaseNoteItems(releaseNote.items).map(({ item, key }) => (
                  <li className="list-disc wrap-anywhere" key={key}>
                    {item}
                  </li>
                ))}
              </ul>
            )}
            {releaseUrl ? (
              <ReleaseLink releaseUrl={releaseUrl} shell={shell}>
                {linkLabel}
              </ReleaseLink>
            ) : null}
          </section>
        );
      })}
      {state.omittedReleaseCount > 0 ? (
        <div className="mt-3">
          <ReleaseLink releaseUrl={getDesktopUpdateReleaseHistoryUrl()} shell={shell}>
            {gt`${plural(
              { count: state.omittedReleaseCount },
              {
                one: part`${{ count: state.omittedReleaseCount }} older release on GitHub`,
                other: part`${{ count: state.omittedReleaseCount }} older releases on GitHub`,
              },
            )}`}
          </ReleaseLink>
        </div>
      ) : null}
    </>
  );
}

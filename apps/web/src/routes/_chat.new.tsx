import { parseNewThreadLink } from "@supaterm/client-runtime/prompt-links";
import { useAtomValue } from "@effect/atom-react";
import { createFileRoute } from "@tanstack/react-router";
import { LinkFailedPage, NewThreadLinkView } from "../components/promptLinks/NewThreadLinkView";
import { useRawLocationSearch } from "../components/promptLinks/useRawLocationSearch";
import { useMessages } from "gt-react";
import { useFormattingLocale } from "../i18n/I18nProvider";
import { useProjects } from "../state/entities";
import { allReachableShellsLiveAtom } from "../state/shell";

function NewThreadLinkRoute() {
  const search = useRawLocationSearch();
  const resolve = useMessages();
  const locale = useFormattingLocale();
  const projects = useProjects();
  const ready = useAtomValue(allReachableShellsLiveAtom);
  // Until the projects load, none can vouch for the link's host. The view waits for them too.
  const parsed = parseNewThreadLink(search, resolve, { locale, projects, anyHost: !ready });
  if (!parsed.ok) {
    return <LinkFailedPage description={parsed.error} />;
  }
  return <NewThreadLinkView key={search} link={parsed.value} />;
}

export const Route = createFileRoute("/_chat/new")({
  component: NewThreadLinkRoute,
});

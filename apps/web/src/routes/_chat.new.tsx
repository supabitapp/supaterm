import { parseNewThreadLink } from "@supaterm/client-runtime/prompt-links";
import { createFileRoute } from "@tanstack/react-router";
import { LinkFailedPage, NewThreadLinkView } from "../components/promptLinks/NewThreadLinkView";
import { useRawLocationSearch } from "../components/promptLinks/useRawLocationSearch";
import { useMessages } from "gt-react";
import { useFormattingLocale } from "../i18n/I18nProvider";

function NewThreadLinkRoute() {
  const search = useRawLocationSearch();
  const resolve = useMessages();
  const locale = useFormattingLocale();
  const parsed = parseNewThreadLink(search, resolve, { locale });
  if (!parsed.ok) {
    return <LinkFailedPage description={parsed.error} />;
  }
  return <NewThreadLinkView key={search} link={parsed.value} />;
}

export const Route = createFileRoute("/_chat/new")({
  component: NewThreadLinkRoute,
});

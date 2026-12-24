import { parseNewThreadLink } from "@supaterm/client-runtime/prompt-links";
import { createFileRoute, Link } from "@tanstack/react-router";
import { LinkPage, NewThreadLinkView } from "../components/promptLinks/NewThreadLinkView";
import { useRawLocationSearch } from "../components/promptLinks/useRawLocationSearch";
import { Button } from "../components/ui/button";
import { T, useMessages } from "gt-react";
import { useFormattingLocale } from "../i18n/I18nProvider";

function NewThreadLinkRoute() {
  const search = useRawLocationSearch();
  const resolve = useMessages();
  const locale = useFormattingLocale();
  const parsed = parseNewThreadLink(search, resolve, { locale });
  if (!parsed.ok) {
    return (
      <LinkPage title={<T>Could not open the link</T>} description={parsed.error}>
        <Button size="sm" render={<Link to="/" replace />}>
          <T>Start a new thread</T>
        </Button>
      </LinkPage>
    );
  }
  return <NewThreadLinkView key={search} link={parsed.value} />;
}

export const Route = createFileRoute("/_chat/new")({
  component: NewThreadLinkRoute,
});

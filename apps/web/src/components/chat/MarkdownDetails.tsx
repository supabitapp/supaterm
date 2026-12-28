import { Children, isValidElement, use, type ComponentProps, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { DisclosureChevron } from "../ui/disclosure-chevron";
import { findRevealRef, MarkdownFindContext } from "./markdownFindContext";
import { useTimelineDisclosure } from "./timelineDisclosure";
import { useGT } from "gt-react";

export function MarkdownDetails({
  children,
  open = false,
  dir,
}: Pick<ComponentProps<"details">, "children" | "open" | "dir">) {
  const gt = useGT();
  const [isOpen, toggle, setIsOpen] = useTimelineDisclosure(open);
  const searching = use(MarkdownFindContext);
  const expanded = isOpen;
  const revealForFind = () => setIsOpen(true);
  const revealRef = findRevealRef(revealForFind);
  const childNodes = Children.toArray(children);
  const summaryIndex = childNodes.findIndex(
    (child) => isValidElement(child) && child.type === "summary",
  );
  const summaryNode = summaryIndex >= 0 ? childNodes[summaryIndex] : null;
  const summary =
    isValidElement<{ children?: ReactNode }>(summaryNode) && summaryNode.props.children
      ? summaryNode.props.children
      : gt({ context: "fallback title of a collapsible section" })`Details`;
  const content = childNodes.filter((_, index) => index !== summaryIndex);

  return (
    <div className="my-2 border-y border-border/60" dir={dir}>
      <Collapsible
        open={isOpen}
        onOpenChange={(_, details) => toggle(details.event)}
        data-markdown-details=""
        data-markdown-details-open={expanded ? "true" : "false"}
      >
        <CollapsibleTrigger
          className="flex w-full items-center gap-2 py-2 text-start text-sm font-medium text-foreground"
          data-markdown-details-summary=""
        >
          <span
            aria-hidden
            className={cn(
              "flex shrink-0 text-muted-foreground transition-transform duration-150 ease-out motion-reduce:transition-none",
              !isOpen && "rtl:rotate-180",
            )}
          >
            <DisclosureChevron open={isOpen} size="sm" />
          </span>
          <span>{summary}</span>
        </CollapsibleTrigger>
        <CollapsiblePanel ref={revealRef} hiddenUntilFound={searching}>
          <div
            className="pb-3 ps-6 text-foreground/[calc(90%+var(--appearance-contrast-boost)/10)]"
            data-markdown-details-content=""
          >
            {content}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}

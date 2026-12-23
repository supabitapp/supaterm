import { FolderPlusIcon } from "@supaterm/icons";
import { select, useGT } from "gt-react";

import { ProjectFavicon } from "../ProjectFavicon";
import { PickerRowContent } from "../ui/picker-row-content";
import { changeRequestTermKind } from "./changeRequestTerm";
import type { PullRequestElsewhere } from "./usePastedPullRequest";

export function PullRequestElsewhereContent({ definition, link, project }: PullRequestElsewhere) {
  const gt = useGT();
  const term = changeRequestTermKind(definition.changeRequest);
  return (
    <PickerRowContent
      className="my-1"
      icon={
        project ? (
          <ProjectFavicon project={project} className="size-3.5" />
        ) : (
          <FolderPlusIcon className="size-3.5 shrink-0 text-muted-foreground" />
        )
      }
      title={
        <span className="max-w-full truncate font-medium">
          {project ? gt`Check out in ${{ project: project.title }}` : gt`Add project`}
        </span>
      }
      description={
        <span className="text-muted-foreground text-xs wrap-anywhere">
          {gt`This ${select({ term }, { mr: "merge request", cr: "change request", other: "pull request" })} is from ${{ repository: link.repository }}`}
        </span>
      }
    />
  );
}

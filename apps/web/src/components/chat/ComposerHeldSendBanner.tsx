import { composerTargetKey, type ComposerThreadTarget } from "../../composerDraftStore";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { usePreparingComposerImages } from "./preparingComposerImages";
import { msg, useGT, plural, part, mSource } from "gt-react";

import { type MessageResolver } from "../../i18n/messages";

const HELD_COMPOSER_SEND_BANNER_ID = "held-composer-send";

function HeldComposerSendStatus({ draftTarget }: { readonly draftTarget: ComposerThreadTarget }) {
  const gt = useGT();
  const preparingCount = usePreparingComposerImages(composerTargetKey(draftTarget)).length;
  const label =
    preparingCount > 0
      ? gt`${plural(
          { count: preparingCount },
          {
            one: "Sending once image is ready",
            other: part`Sending once ${{ count: preparingCount }} images are ready`,
          },
        )}`
      : gt`Sending message`;
  return <span aria-live="polite">{label}</span>;
}

/** Shown while a send waits for pasted or dropped images to finish compressing. */
export function heldComposerSendBannerItem(
  input: {
    readonly draftTarget: ComposerThreadTarget;
    readonly onCancel: () => void;
  },
  resolve: MessageResolver = mSource,
): ComposerBannerStackItem {
  return {
    id: HELD_COMPOSER_SEND_BANNER_ID,
    variant: "info",
    icon: <Spinner size="xs" aria-hidden="true" />,
    title: <HeldComposerSendStatus draftTarget={input.draftTarget} />,
    description: resolve(msg("Edit or press Esc to cancel")),
    actions: (
      <Button
        size="xs"
        variant="ghost"
        onPointerDown={(event) => event.preventDefault()}
        onClick={input.onCancel}
      >
        {resolve(msg("Cancel"))}
      </Button>
    ),
  };
}

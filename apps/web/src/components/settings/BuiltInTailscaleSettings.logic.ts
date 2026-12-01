import { TailnetHostname } from "@supaterm/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";

import { m, type MessageResolver } from "~/i18n/messages";

const decodeHostname = Schema.decodeUnknownOption(TailnetHostname);

export function normalizeTailnetHostnameDraft(value: string): string {
  return value.toLowerCase().replace(/[\s_.]+/g, "-");
}

export function tailnetHostnameDraftError(
  draft: string,
  resolve: MessageResolver = m,
): string | null {
  if (draft.trim() === "") return resolve(msg("Enter a machine name."));
  return Option.isSome(decodeHostname(draft))
    ? null
    : resolve(
        msg(
          "Use up to 63 lowercase letters, numbers, and hyphens, starting and ending with a letter or number.",
        ),
      );
}

import { EMPTY_LINK_DRAFT, type LinkDraft } from "@supaterm/client-runtime/link-form";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

export const linkDraftAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make<LinkDraft>(EMPTY_LINK_DRAFT).pipe(
    Atom.keepAlive,
    Atom.withLabel(`mobile:link-draft:${environmentId}`),
  ),
);

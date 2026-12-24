import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";

import {
  assignProjectColors,
  preferredProjectColor,
  projectColorKey,
  type ProjectIdentity,
} from "@supaterm/shared/projectIdentity";
import { projectMonogram } from "@supaterm/shared/projectMonogram";
import { environmentProjects } from "./projects";

const projectColorsAtom = Atom.make((get) =>
  assignProjectColors(
    get(environmentProjects.projectsAtom).filter((project) => !project.isScratch),
  ),
).pipe(Atom.withLabel("project-colors"));

// Keyed per project so a tile only re-renders when its own color changes.
const projectColorAtom = Atom.family((colorKey: string) =>
  Atom.make((get) => get(projectColorsAtom).get(colorKey) ?? preferredProjectColor(colorKey)).pipe(
    Atom.withLabel(`project-color:${colorKey}`),
  ),
);

export function useProjectIdentity(projectName: string): ProjectIdentity {
  return {
    monogram: projectMonogram(projectName),
    color: useAtomValue(projectColorAtom(projectColorKey(projectName))),
  };
}

import { candidateName } from '@/diagnosis/conditions';
import type { Answer, Candidate, Treatment } from '@/diagnosis/types';

import { isPotOnly } from './potOnly';
import { type SourcedSteps, sourcedStepsFor } from './sourcedSteps';

// What the treatment plan says about one problem.
export type TreatmentView = {
  title: string;
  healthy: boolean;
  unsure: boolean;
  natural: string[];
  prevention: string[];
  chemical: string[];
  about: string | null;
  // Steps from a trusted page (treatment-protocols-v1 part B), or null.
  sourced: SourcedSteps | null;
};

export function treatmentView(
  top: Candidate,
  treatment: Record<string, Treatment> | undefined,
  unsure: boolean,
  // The "Where is it growing?" answer. Missing on scans saved before it was asked.
  location?: Answer,
): TreatmentView {
  const healthy = top.conditionId === 'healthy';
  const id = healthy ? undefined : top.disease?.id;
  // Own keys only: a stored id such as "constructor" must not reach the object prototype.
  const notes =
    id !== undefined && treatment && Object.prototype.hasOwnProperty.call(treatment, id)
      ? treatment[id]
      : undefined;
  // Only removes notes, never edits one. Chemical notes stay: the spec leaves that group as is.
  const fit = (list: string[] = []) =>
    location === 'location_ground' ? list.filter((note) => !isPotOnly(note)) : list;
  return {
    title: candidateName(top),
    healthy,
    unsure,
    natural: fit(notes?.biological),
    prevention: fit(notes?.prevention),
    chemical: notes?.chemical ?? [],
    about: healthy ? null : top.disease?.description?.trim() || null,
    sourced: healthy || !top.disease ? null : sourcedStepsFor(top.disease.name),
  };
}

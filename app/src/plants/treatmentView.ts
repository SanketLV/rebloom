import { candidateName } from '@/diagnosis/conditions';
import type { Candidate, Treatment } from '@/diagnosis/types';

// What the treatment plan says about one problem.
export type TreatmentView = {
  title: string;
  healthy: boolean;
  unsure: boolean;
  natural: string[];
  prevention: string[];
  chemical: string[];
  about: string | null;
};

export function treatmentView(
  top: Candidate,
  treatment: Record<string, Treatment> | undefined,
  unsure: boolean,
): TreatmentView {
  const healthy = top.conditionId === 'healthy';
  const id = healthy ? undefined : top.disease?.id;
  // Own keys only: a stored id such as "constructor" must not reach the object prototype.
  const notes =
    id !== undefined && treatment && Object.prototype.hasOwnProperty.call(treatment, id)
      ? treatment[id]
      : undefined;
  return {
    title: candidateName(top),
    healthy,
    unsure,
    natural: notes?.biological ?? [],
    prevention: notes?.prevention ?? [],
    chemical: notes?.chemical ?? [],
    about: healthy ? null : top.disease?.description?.trim() || null,
  };
}

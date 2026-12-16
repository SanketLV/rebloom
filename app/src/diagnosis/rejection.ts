import type { Candidate, Diagnosis } from './types';

const problem = (c: Candidate) => c.disease?.id ?? c.conditionId;

// Records "Was this right?" on the problem that `shown` has on top, wherever it ranks in `list`.
export function markVerdict(list: Diagnosis, shown: Diagnosis, no: boolean): Diagnosis {
  const top = shown.candidates[0];
  if (!top) return list;
  return {
    ...list,
    candidates: list.candidates.map((c) => {
      if (problem(c) !== problem(top)) return c;
      const { rejected: _, ...rest } = c;
      return no ? { ...rest, rejected: true } : rest;
    }),
  };
}

// Gives each problem in `list` the verdict it has in `stored`. A stored list that can't be read is
// empty and says nothing.
export function copyVerdicts(list: Diagnosis, stored: Diagnosis): Diagnosis {
  if (stored.candidates.length === 0) return list;
  const rejected = new Set(stored.candidates.filter((c) => c.rejected).map(problem));
  return {
    ...list,
    candidates: list.candidates.map(({ rejected: _, ...c }) =>
      rejected.has(problem(c)) ? { ...c, rejected: true } : c,
    ),
  };
}

// Whether the top problem is one the user rejected. `saidNo`: the live feedback is "No". A "No"
// stored before problems were marked counts for whatever is on top.
export function isRejected(candidates: Candidate[], saidNo: boolean): boolean {
  if (candidates[0]?.rejected) return true;
  return saidNo && !candidates.some((c) => c.rejected);
}

import { Redirect } from 'expo-router';

import { isDemoDiagnoser, isSpeciesUnsure, isUnsure } from '@/diagnosis/confidence';
import { KINDWISE_ID } from '@/diagnosis/kindwiseMap';
import { isRejected } from '@/diagnosis/rejection';
import type { Diagnosis } from '@/diagnosis/types';
import { goBackOr, useAndroidBackOr } from '@/lib/goBack';
import { TreatmentFrame, TreatmentPlan } from '@/plants/components/TreatmentPlan';
import { careContext } from '@/plants/recovery';
import { treatmentView } from '@/plants/treatmentView';
import { useScanSession } from '@/scan/session';

// Demo results carry no species at all, so they get no species line.
function speciesLine(result: Diagnosis): string | null {
  if (result.diagnoserId !== KINDWISE_ID) return null;
  return isSpeciesUnsure(result) ? 'Species not sure' : (result.species?.[0]?.name ?? null);
}

// The plan for the scan on screen; a saved plant's plan is /plant/[id].
export default function TreatmentScreen() {
  const { state, confirmFirstVisit } = useScanSession();
  const { diagnosis, result, photo, rejected = false, scannedAt, answers } = state;
  useAndroidBackOr('/plants');
  // A deep link or a restart has no scan to show.
  if (!result || result.candidates.length === 0) return <Redirect href="/plants" />;
  const declined = isRejected(result.candidates, rejected);
  const demo = isDemoDiagnoser(result.diagnoserId);
  const unsure = isUnsure(result, diagnosis);
  const context = careContext(result.candidates[0], answers.location, unsure, demo, declined);

  return (
    <TreatmentFrame onBack={() => goBackOr('/plants')}>
      <TreatmentPlan
        view={treatmentView(result.candidates[0], result.treatment, unsure, answers.location)}
        photoUri={photo?.uri ?? null}
        subject={speciesLine(result)}
        scannedAt={scannedAt}
        demo={demo}
        rejected={declined}
        recovery={
          context
            ? {
                context,
                journal: null,
                fresh: true,
                confirmedChoice: state.firstVisit?.choice,
                onConfirm: async (choice) => {
                  confirmFirstVisit(state.scanId, state.firstVisit?.choice === choice ? state.firstVisit : {
                    choice,
                    confirmedAt: new Date().toISOString(),
                  });
                  goBackOr('/scan/result');
                },
              }
            : undefined
        }
      />
    </TreatmentFrame>
  );
}

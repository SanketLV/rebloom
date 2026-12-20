import { Redirect } from 'expo-router';

import { isDemoDiagnoser, isSpeciesUnsure, isUnsure } from '@/diagnosis/confidence';
import { KINDWISE_ID } from '@/diagnosis/kindwiseMap';
import { isRejected } from '@/diagnosis/rejection';
import type { Diagnosis } from '@/diagnosis/types';
import { goBackOr, useAndroidBackOr } from '@/lib/goBack';
import { TreatmentFrame, TreatmentPlan } from '@/plants/components/TreatmentPlan';
import { treatmentView } from '@/plants/treatmentView';
import { useScanSession } from '@/scan/session';

// Demo results carry no species at all, so they get no species line.
function speciesLine(result: Diagnosis): string | null {
  if (result.diagnoserId !== KINDWISE_ID) return null;
  return isSpeciesUnsure(result) ? 'Species not sure' : (result.species?.[0]?.name ?? null);
}

// The plan for the scan on screen; a saved plant's plan is /plant/[id].
export default function TreatmentScreen() {
  const { diagnosis, result, photo, rejected = false, scannedAt, answers } = useScanSession().state;
  useAndroidBackOr('/plants');
  // A deep link or a restart has no scan to show.
  if (!result || result.candidates.length === 0) return <Redirect href="/plants" />;

  return (
    <TreatmentFrame onBack={() => goBackOr('/plants')}>
      <TreatmentPlan
        view={treatmentView(
          result.candidates[0],
          result.treatment,
          isUnsure(result, diagnosis),
          answers.location,
        )}
        photoUri={photo?.uri ?? null}
        subject={speciesLine(result)}
        scannedAt={scannedAt}
        demo={isDemoDiagnoser(result.diagnoserId)}
        rejected={isRejected(result.candidates, rejected)}
      />
    </TreatmentFrame>
  );
}

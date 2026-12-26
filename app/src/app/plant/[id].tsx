import { Redirect, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { isDemoDiagnoser } from '@/diagnosis/confidence';
import { goBackOr, useAndroidBackOr } from '@/lib/goBack';
import { photoUri } from '@/photos/photos';
import { TreatmentFrame, TreatmentPlan } from '@/plants/components/TreatmentPlan';
import { careContext } from '@/plants/recovery';
import { treatmentView } from '@/plants/treatmentView';
import { savePlantVisit } from '@/scan/saveScan';
import { getPlantPlan, type PlantPlan } from '@/storage/plantsRepo';
import { colors, spacing, type } from '@/theme/tokens';

const FAILED = "Couldn't open this plant";
const OPENING = 'Opening your plant';

type Load =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'missing' }
  | { status: 'ready'; plan: PlantPlan };

// The treatment plan of a saved plant's latest scan. Outside the scan stack, so it starts no scan.
export default function PlantPlanScreen() {
  const db = useSQLiteContext();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useAndroidBackOr('/plants');

  useEffect(() => {
    let active = true;
    getPlantPlan(db, id).then(
      (plan) => active && setLoad(plan ? { status: 'ready', plan } : { status: 'missing' }),
      () => active && setLoad({ status: 'failed' }),
    );
    return () => {
      active = false;
    };
  }, [db, id, attempt]);

  // iOS has no live regions. Retry passes through 'loading', so a second failure is said again.
  // Loading is said only if it lasts, so a quick read stays quiet.
  useEffect(() => {
    if (load.status === 'failed') AccessibilityInfo.announceForAccessibility(FAILED);
    if (load.status !== 'loading') return;
    const timer = setTimeout(() => AccessibilityInfo.announceForAccessibility(OPENING), 500);
    return () => clearTimeout(timer);
  }, [load.status]);

  if (load.status === 'missing') return <Redirect href="/plants" />;
  const plan = load.status === 'ready' ? load.plan : null;
  const context =
    plan &&
    careContext(
      plan.candidate,
      plan.location,
      plan.unsure,
      isDemoDiagnoser(plan.diagnoserId),
      plan.rejected,
    );

  const retry = () => {
    setLoad({ status: 'loading' });
    setAttempt((n) => n + 1);
  };

  return (
    <TreatmentFrame onBack={() => goBackOr('/plants')}>
      {load.status === 'ready' ? (
        <TreatmentPlan
          recovery={
            plan && context
              ? {
                  context,
                  journal: plan.recovery,
                  onConfirm: async (choice) => {
                    const recovery = await savePlantVisit(
                      db,
                      id,
                      plan.scanId,
                      plan.recovery,
                      choice,
                      new Date().toISOString(),
                    );
                    setLoad((current) =>
                      current.status === 'ready' && current.plan === plan
                        ? { status: 'ready', plan: { ...plan, recovery } }
                        : current,
                    );
                  },
                }
              : undefined
          }
          view={treatmentView(
            load.plan.candidate,
            load.plan.treatment,
            load.plan.unsure,
            load.plan.location,
          )}
          photoUri={photoUri(load.plan.photoPath)}
          subject={load.plan.name}
          scannedAt={load.plan.scannedAt}
          demo={isDemoDiagnoser(load.plan.diagnoserId)}
          rejected={load.plan.rejected}
        />
      ) : (
        <View style={styles.middle}>
          {load.status === 'loading' ? (
            <ActivityIndicator color={colors.primary} accessibilityLabel={OPENING} />
          ) : (
            <>
              <Text accessibilityRole="alert" style={[type.title, styles.error]}>
                {FAILED}
              </Text>
              <Button label="Try again" onPress={retry} />
            </>
          )}
        </View>
      )}
    </TreatmentFrame>
  );
}

const styles = StyleSheet.create({
  middle: { flex: 1, justifyContent: 'center', padding: spacing.xl, gap: spacing.lg },
  error: { color: colors.text, textAlign: 'center' },
});

import { Stack } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect } from 'react';

import { sweepTempPhotos } from '@/photos/photos';
import { removeUnfinishedScan } from '@/scan/saveScan';
import { ScanSessionProvider } from '@/scan/session';
import { saveAnswers } from '@/storage/scansRepo';

// The scan flow: camera → analyzing → questions → result, inside the
// full-screen modal. The session lives exactly as long as this layout.
export default function ScanLayout() {
  const db = useSQLiteContext();
  // On open, before the user can take a photo: no photo of this scan exists
  // yet, so a leftover from a killed app or a late write is all it can hit.
  useEffect(() => {
    sweepTempPhotos();
  }, []);

  return (
    // A scan nobody saved goes with its row, its stored photo and the server's copy (best effort:
    // My Plants shows it otherwise; the server sweeps its copy after 7 days).
    <ScanSessionProvider
      onDiscard={(scanId) => void removeUnfinishedScan(db, scanId).catch(() => {})}
      // Best effort: if it fails, reopening the scan asks the questions again.
      onAnswered={(scanId, answers, questionAnswer) =>
        void saveAnswers(db, scanId, answers, questionAnswer, new Date().toISOString()).catch(() => {})
      }>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="index" />
        {/* Back on Analyzing cancels the run; the swipe would race it. */}
        <Stack.Screen name="analyzing" options={{ gestureEnabled: false }} />
        <Stack.Screen name="questions" />
        <Stack.Screen name="result" />
        <Stack.Screen name="treatment" />
        <Stack.Screen name="resume" options={{ animation: 'none' }} />
      </Stack>
    </ScanSessionProvider>
  );
}

import { CameraView, useCameraPermissions } from 'expo-camera';
import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, AppState, Image, StyleSheet, Text, View } from 'react-native';

import { TextButton } from '@/components/Button';
import { useSingleFlight } from '@/lib/useSingleFlight';
import { colors, radius, spacing, type } from '@/theme/tokens';

const modes = {
  align: { title: 'Line up the leaf with the faded photo', button: 'Show live view', next: 'live' },
  live: { title: 'Live camera', button: 'Show original', next: 'original' },
  original: { title: 'Original scan', button: 'Line up again', next: 'align' },
} as const;

function Comparison({ uri, close }: { uri: string; close: () => void }) {
  const [permission, request] = useCameraPermissions();
  const [failed, setFailed] = useState(false);
  const [missing, setMissing] = useState(false);
  const [mode, setMode] = useState<keyof typeof modes>('align');
  const allow = useSingleFlight(async () => {
    try {
      await request();
    } catch {
      setFailed(true);
    }
  });
  // No shutter or new file. Release the preview when the user leaves the app.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') close();
    });
    return () => sub.remove();
  }, [close]);

  const live = permission?.granted && !failed && !missing;
  const status = missing
    ? 'Original photo unavailable. Compare the leaves by eye.'
    : failed
      ? 'Camera unavailable. Use the original photo or close and try again.'
      : !permission
        ? 'Checking camera access…'
        : !live
          ? 'Camera access is off. You can compare the plant with this photo by eye.'
          : modes[mode].title;
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(status);
  }, [status]);

  return (
    <View style={styles.body}>
      <Text accessibilityLiveRegion="polite" style={[type.bodyStrong, styles.text]}>
        {status}
      </Text>
      {!missing && (
        <View style={styles.frame}>
          {live && mode !== 'original' && (
            <CameraView style={StyleSheet.absoluteFill} onMountError={() => setFailed(true)} />
          )}
          {(!live || mode !== 'live') && (
            <Image
              source={{ uri }}
              resizeMode="contain"
              accessibilityLabel="Original scan for comparison"
              onError={() => setMissing(true)}
              style={[StyleSheet.absoluteFill, live && mode === 'align' && styles.overlay]}
            />
          )}
        </View>
      )}
      {live && <TextButton label={modes[mode].button} onPress={() => setMode(modes[mode].next)} />}
      {!missing && !failed && permission && !permission.granted && permission.canAskAgain && (
        <TextButton label="Allow camera" disabled={allow.busy} onPress={allow.run} />
      )}
      <TextButton label="Close comparison" onPress={close} />
    </View>
  );
}

export function LeafComparison({ uri }: { uri: string }) {
  return useIsFocused() ? <FocusedComparison uri={uri} /> : null;
}

function FocusedComparison({ uri }: { uri: string }) {
  const [open, setOpen] = useState(false);
  if (open) return <Comparison uri={uri} close={() => setOpen(false)} />;
  return (
    <View>
      <TextButton label="Compare with camera" onPress={() => setOpen(true)} />
      <Text style={[type.caption, styles.muted]}>
        Line up the same leaf in similar light. No new photo is saved or sent. No scan credit
        needed.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.sm },
  text: { color: colors.text },
  muted: { color: colors.textSecondary },
  frame: {
    width: '100%',
    aspectRatio: 1,
    backgroundColor: colors.photoBg,
    overflow: 'hidden',
    borderRadius: radius.sm,
  },
  overlay: { opacity: 0.45 },
});

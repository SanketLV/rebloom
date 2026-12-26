import { useFocusEffect, useRouter } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useCallback, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TextButton } from '@/components/Button';
import { IconButton } from '@/components/IconButton';
import { ProfileIcon } from '@/components/icons';
import { photoUri } from '@/photos/photos';
import { formatCheck } from '@/plants/formatDay';
import { useCheckTime } from '@/plants/useCheckTime';
import { scheduledChecks, type ScheduledCheck, type UnreadableCheck } from '@/storage/plantsRepo';
import { colors, radius, spacing, type } from '@/theme/tokens';

export default function TodayScreen() {
  const router = useRouter();
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const now = useCheckTime();
  const opening = useRef(false);
  const hasLoaded = useRef(false);
  const [checks, setChecks] = useState<(ScheduledCheck | UnreadableCheck)[] | 'failed' | 'loading'>('loading');
  const [attempt, setAttempt] = useState(0);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      opening.current = false;
      // On refocus, the previous list stays visible while the refresh runs.
      const timer = hasLoaded.current ? undefined : setTimeout(
        () => AccessibilityInfo.announceForAccessibility(attempt ? 'Retrying check-ins' : 'Loading check-ins'),
        500,
      );
      scheduledChecks(db, new Date().toISOString())
        .then(
          (rows) => {
            if (!active) return;
            hasLoaded.current = true;
            setChecks(rows);
            const unreadable = rows.filter((row) => row.dueAt === null).length;
            const planned = rows.length - unreadable;
            const announcement = [
              planned ? `Planned check-ins, ${planned}.` : '',
              unreadable ? `Couldn’t read ${unreadable} recovery ${unreadable === 1 ? 'log' : 'logs'}.` : '',
            ].filter(Boolean).join(' ');
            if (announcement) AccessibilityInfo.announceForAccessibility(announcement);
          },
          () => {
            if (!active) return;
            hasLoaded.current = true;
            setChecks('failed');
            AccessibilityInfo.announceForAccessibility('Couldn’t load check-ins. Try again.');
          },
        )
        .finally(() => clearTimeout(timer));
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }, [db, attempt]),
  );

  const planned = Array.isArray(checks) ? checks.filter((item) => item.dueAt !== null) : [];
  const openPlant = (id: string) => {
    if (opening.current) return;
    opening.current = true;
    router.push({ pathname: '/plant/[id]', params: { id } });
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.xl }]}>
      <View style={styles.row}>
        <Text accessibilityRole="header" style={[type.screenTitle, styles.title]}>
          Today
        </Text>
        <IconButton label="Profile and settings" onPress={() => router.push('/settings')}>
          <ProfileIcon color={colors.text} size={22} />
        </IconButton>
      </View>
      {checks === 'loading' ? (
        <Text accessibilityLiveRegion="polite" style={[type.body, styles.muted]}>
          Loading check-ins…
        </Text>
      ) : checks === 'failed' ? (
        <View style={styles.card}>
          <Text accessibilityRole="alert" style={[type.body, styles.text]}>
            Couldn’t load check-ins.
          </Text>
          <TextButton
            label="Try again"
            onPress={() => {
              hasLoaded.current = false;
              setChecks('loading');
              setAttempt((value) => value + 1);
            }}
          />
        </View>
      ) : checks.length === 0 ? (
        <View style={styles.card}>
          <Text accessibilityRole="header" style={[type.sheetTitle, styles.text]}>
            No check-ins planned
          </Text>
          <Text style={[type.body, styles.muted]}>
            Open a treatment plan after a scan or from My Plants. Record your first step to see when
            to check back.
          </Text>
          <TextButton label="Open My Plants" onPress={() => router.navigate('/plants')} />
        </View>
      ) : (
        <>
          <Text accessibilityLiveRegion="polite" style={[type.body, styles.muted]}>
            {planned.filter((item) => item.dueAt <= now).length} due now · {planned.length} planned
          </Text>
          {checks.map((item) => {
            if (item.dueAt === null) {
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${item.name}, couldn’t read recovery log. Open plant.`}
                  onPress={() => openPlant(item.id)}
                  style={styles.card}>
                  <Text style={[type.sheetTitle, styles.text]}>{item.name}</Text>
                  <Text style={[type.body, styles.muted]}>
                    Couldn’t read the recovery log. Open this plant to see what to do next.
                  </Text>
                </Pressable>
              );
            }
            const due = item.dueAt <= now;
            const date = formatCheck(item.dueAt);
            const status = due ? 'Check now' : 'Next check';
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={`${item.name}, ${status}, ${date}. ${item.watch}`}
                onPress={() => openPlant(item.id)}
                style={({ pressed }) => [
                  styles.card,
                  due && styles.due,
                  pressed && styles.pressed,
                ]}>
                <View style={styles.row}>
                  <Image source={{ uri: photoUri(item.photoPath) }} style={styles.photo} />
                  <View style={styles.details}>
                    <Text style={[type.chip, due ? styles.light : styles.muted]}>
                      {status} · {date}
                    </Text>
                    <Text style={[type.sheetTitle, due ? styles.light : styles.text]}>
                      {item.name}
                    </Text>
                  </View>
                </View>
                <Text style={[type.body, due ? styles.light : styles.text]}>{item.watch}</Text>
              </Pressable>
            );
          })}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, gap: spacing.lg },
  title: { color: colors.text, flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  details: { flex: 1, gap: spacing.xs },
  photo: { width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.photoBg },
  card: {
    padding: spacing.lg,
    gap: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  due: { backgroundColor: colors.primary },
  pressed: { opacity: 0.8 },
  text: { color: colors.text },
  muted: { color: colors.textSecondary },
  light: { color: colors.onPrimary },
});

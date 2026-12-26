import { useRef, useState } from 'react';
import { AccessibilityInfo, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { useSingleFlight } from '@/lib/useSingleFlight';
import { colors, radius, spacing, type } from '@/theme/tokens';

import { formatCheck, formatDay } from '../formatDay';
import { type CareContext, type CareSource, nextVisit } from '../recovery';
import { useCheckTime } from '../useCheckTime';
import { LeafComparison } from './LeafComparison';

export type RecoveryProps = {
  photo?: string | null;
  context: CareContext;
  journal: string | null;
  onConfirm: (choice: string) => Promise<void>;
  fresh?: boolean;
  confirmedChoice?: string;
};

function Control({
  label,
  onPress,
  primary,
  busy = false,
  link = false,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  busy?: boolean;
  link?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole={link ? 'link' : 'button'}
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy, busy: busy && primary }}
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.control,
        primary && styles.primary,
        link && styles.link,
        pressed && styles.pressed,
      ]}>
      <Text
        style={[type.bodyStrong, styles.text, primary && styles.light, link && styles.underline]}>
        {busy && primary ? 'Saving…' : label}
      </Text>
    </Pressable>
  );
}

function SourceLink({ source: [name, url] }: { source: CareSource }) {
  const opening = useRef(false);
  const [failed, setFailed] = useState(false);
  const open = async () => {
    if (opening.current) return;
    opening.current = true;
    setFailed(false);
    try {
      await Linking.openURL(url);
    } catch {
      setFailed(true);
      AccessibilityInfo.announceForAccessibility('Couldn’t open the source. Try again later.');
    } finally {
      opening.current = false;
    }
  };
  return (
    <>
      <Control link label={name} onPress={open} />
      {failed && (
        <Text accessibilityRole="alert" style={[type.caption, styles.text]}>
          Couldn’t open the source. Try again later.
        </Text>
      )}
    </>
  );
}

const failedMessage = 'Couldn’t save. Try again or reopen the plant to see its latest entry.';

export function RecoveryCard({ context, journal, onConfirm, fresh, photo, confirmedChoice }: RecoveryProps) {
  const [selected, select] = useState(confirmedChoice);
  const [error, setError] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const now = useCheckTime();
  const visit = nextVisit(context, journal, now);
  const choice = visit?.choices.find((c) => c.id === selected);
  const save = useSingleFlight(async () => {
    if (!choice) return;
    setError(false);
    try {
      await onConfirm(choice.id);
      if (!fresh) AccessibilityInfo.announceForAccessibility('Saved. ' + choice.title);
      select(undefined);
    } catch {
      setError(true);
      AccessibilityInfo.announceForAccessibility(failedMessage);
    }
  });

  if (!visit)
    return (
      <View style={styles.card}>
        <Text accessibilityRole="alert" style={[type.body, styles.text]}>
          We couldn’t read this recovery log. Reopen the plant or start a new scan before treating.
        </Text>
      </View>
    );
  const { last, dueAt, choices, question, hint } = visit;
  const due = dueAt && now >= dueAt;
  const title = choice?.title ?? (last && !due ? last.title : question);
  const confirm = choice && choice.id === confirmedChoice
    ? 'Save plant to start tracking'
    : choice?.product
    ? 'I checked the label and used it'
    : choice?.observation
      ? last
        ? 'Save check-in'
        : 'Save observation'
      : 'I did this';
  const status = choice
    ? choice.product
      ? 'Product option'
      : choice.observation
        ? 'Your next step'
        : 'At home'
    : !last
      ? 'Start here'
      : due
        ? 'Check-in due'
        : dueAt
          ? 'In progress'
          : 'Plan closed';
  const main = choice ?? last;
  return (
    <View style={styles.card}>
      <View style={styles.intro} accessibilityLiveRegion="polite">
        <Text style={[type.label, styles.kicker]}>{status}</Text>
        <Text accessibilityRole="header" style={[type.sheetTitle, styles.text]}>
          {title}
        </Text>
        {choice && <Text style={[type.caption, styles.muted]}>{choice.label}</Text>}
        {!choice && last && due && (
          <Text style={[type.bodyStrong, styles.text]}>Last step · {last.title}</Text>
        )}
        {!choice && last && !due && !last.observation && (
          <Text style={[type.body, styles.text]}>
            Step recorded. Check for changes before taking another action.
          </Text>
        )}
        {main && (choice || (!due && last?.observation)) && (
          <Text style={[type.body, styles.text]}>{main.action}</Text>
        )}
        {main?.product && (
          <Text style={[type.bodyStrong, styles.caution]}>
            Follow the label for this plant and location. Keep away from children and pets. If
            unsure, skip the product.
          </Text>
        )}
      </View>
      {!choice && !last && <Text style={[type.body, styles.text]}>{hint}</Text>}
      {main && main.watch !== '' && (
        <View style={styles.watch}>
          <Text style={[type.chip, styles.light]}>
            {choice
              ? 'Check in ' + choice.days + (choice.days === 1 ? ' day' : ' days')
              : dueAt && (due ? 'Due ' : 'Next check · ') + formatCheck(dueAt)}
          </Text>
          <Text style={[type.body, styles.light]}>{main.watch}</Text>
        </View>
      )}
      {!choice && dueAt && photo && <LeafComparison uri={photo} />}
      {choice ? (
        <>
          {fresh && (
            <Text style={[type.caption, styles.muted]}>
              Save the plant next to keep this entry.
            </Text>
          )}
          {error && (
            <Text
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              style={[type.body, styles.error]}>
              {failedMessage}
            </Text>
          )}
          <Control primary label={confirm} busy={save.busy} onPress={save.run} />
          <Control
            label="Change answer"
            busy={save.busy}
            onPress={() => {
              select(undefined);
              setError(false);
              AccessibilityInfo.announceForAccessibility(question);
            }}
          />
        </>
      ) : (
        choices.map((item) => (
          <Control
            key={item.id}
            label={item.product ? 'Product option · ' + item.label : item.label}
            onPress={() => {
              select(item.id);
              AccessibilityInfo.announceForAccessibility(item.title + '. ' + item.action);
            }}
          />
        ))
      )}

      {!choice && last && (
        <>
          <Control
            label={showHistory ? 'Hide recovery log' : 'View recovery log'}
            onPress={() => setShowHistory((value) => !value)}
          />
          {showHistory &&
            [...visit.history].reverse().map((entry, i) => (
              <View key={i} style={styles.entry}>
                <Text style={[type.caption, styles.muted]}>
                  {formatDay(entry.at)} · {entry.label}
                </Text>
                <Text style={[type.bodyStrong, styles.text]}>{entry.title}</Text>
              </View>
            ))}
        </>
      )}
      {visit.sources.length > 0 && (
        <View style={styles.entry}>
          <Text style={[type.chip, styles.muted]}>Care sources</Text>
          {visit.sources.map((source) => (
            <SourceLink key={source[1]} source={source} />
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radius.md,
    padding: spacing.lg,
    backgroundColor: colors.surface,
    gap: spacing.md,
    borderWidth: 1,
    borderColor: colors.line,
  },
  intro: { gap: spacing.sm },
  text: { color: colors.text },
  muted: { color: colors.textSecondary },
  kicker: { color: colors.healthy, textTransform: 'uppercase' },
  light: { color: colors.onPrimary },
  caution: {
    color: colors.accent,
    backgroundColor: colors.accentTint,
    padding: spacing.md,
    borderRadius: radius.sm,
  },
  error: { color: colors.severe },
  watch: {
    backgroundColor: colors.primaryRaised,
    padding: spacing.lg,
    gap: spacing.sm,
    borderRadius: radius.sm,
  },
  control: {
    minHeight: 48,
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.controlBorder,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  primary: { backgroundColor: colors.primary, borderColor: colors.primary, alignItems: 'center' },
  link: { borderWidth: 0, paddingHorizontal: 0 },
  underline: { textDecorationLine: 'underline', color: colors.primary },
  pressed: { opacity: 0.75 },
  entry: { borderTopWidth: 1, borderColor: colors.line, paddingTop: spacing.md, gap: spacing.xs },
});

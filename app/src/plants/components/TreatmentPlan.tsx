import { type ReactNode, useRef, useState } from 'react';
import {
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { IconButton } from '@/components/IconButton';
import { ChevronLeftIcon } from '@/components/icons';
import { DemoTag } from '@/scan/components/DemoTag';
import { colors, radius, spacing, touchTarget, type } from '@/theme/tokens';

import type { SourcedSteps } from '../sourcedSteps';
import type { TreatmentView } from '../treatmentView';
import { formatDay } from '../formatDay';
import { RecoveryCard, type RecoveryProps } from './RecoveryCard';

// The header both routes share, also while a saved plant is loading or failed to load.
export function TreatmentFrame({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  // One Back per screen: a second tap before it closes would also pop the screen underneath.
  const left = useRef(false);
  const back = () => {
    if (left.current) return;
    left.current = true;
    onBack();
  };
  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.top}>
        <IconButton label="Back" onPress={back}>
          <ChevronLeftIcon color={colors.text} size={22} />
        </IconButton>
        <Text style={[type.bodyStrong, styles.text]}>Treatment plan</Text>
        <View style={styles.topSpacer} />
      </View>
      {children}
    </View>
  );
}

// Kindwise's notes as it wrote them. Dots, not numbers: the lists have no order in time.
function Notes({ notes, dot }: { notes: string[]; dot: string }) {
  return notes.map((note, i) => (
    <View key={i} style={styles.note}>
      <View style={[styles.dot, { backgroundColor: dot }]} />
      <Text style={[type.body, styles.noteText]}>{note}</Text>
    </View>
  ));
}

function Heading({ children }: { children: string }) {
  return (
    <Text accessibilityRole="header" style={[type.section, styles.text]}>
      {children}
    </Text>
  );
}

function CareCard({ title, notes }: { title: string; notes: string[] }) {
  if (notes.length === 0) return null;
  return (
    <View style={styles.card}>
      <Heading>{title}</Heading>
      <Notes notes={notes} dot={colors.primary} />
    </View>
  );
}

// Steps from a trusted page (treatment-protocols-v1 part B). The link opens only the fixed URL from
// the table, never text from Kindwise.
function Sourced({ sourced }: { sourced: SourcedSteps }) {
  const { name, title, url } = sourced.source;
  // One open at a time: a double tap opened the browser twice (break-test #5).
  const opening = useRef(false);
  const open = () => {
    if (opening.current) return;
    opening.current = true;
    // Rejects only when no app can open https; offline, the browser shows its own message.
    Linking.openURL(url)
      .catch(() => {})
      .finally(() => {
        opening.current = false;
      });
  };
  return (
    <View style={styles.card}>
      <Heading>{sourced.title}</Heading>
      <Notes notes={sourced.steps} dot={colors.primary} />
      <Pressable
        onPress={open}
        accessibilityRole="link"
        accessibilityLabel={`Source: ${name}, ${title}. Opens in your browser.`}
        style={styles.source}>
        <Text style={[type.small, styles.link]}>Source: {name}</Text>
      </Pressable>
    </View>
  );
}

function Message({ children }: { children: string }) {
  return (
    <View style={styles.card}>
      <Text style={[type.body, styles.text]}>{children}</Text>
    </View>
  );
}

// Closed until tapped, with the safety line above the notes.
function Chemical({ notes, unsure }: { notes: string[]; unsure: boolean }) {
  const [open, setOpen] = useState(false);
  if (notes.length === 0) return null;
  return (
    <View style={styles.chemical}>
      {/* Outside the button: a screen reader can't offer one element as heading and button. */}
      <Text accessibilityRole="header" style={[type.section, styles.accent, styles.chemicalTitle]}>
        Chemical treatment
      </Text>
      <Pressable
        onPress={() => setOpen((value) => !value)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel="Chemical treatment, products to handle with care"
        style={styles.chemicalHeader}>
        <Text style={[type.small, styles.accent, styles.fill]}>Products to handle with care</Text>
        <Text style={[type.chip, styles.accent, styles.underline]}>{open ? 'Hide' : 'Show'}</Text>
      </Pressable>
      {open && (
        <View style={styles.chemicalBody}>
          {unsure && (
            <Text style={[type.bodyStrong, styles.accent]}>
              {"We're not sure this is the problem."}
            </Text>
          )}
          <View style={styles.safety}>
            <Text style={[type.bodyStrong, styles.text]}>
              Follow the product label. Keep it away from children and pets.
            </Text>
          </View>
          <Notes notes={notes} dot={colors.accent} />
        </View>
      )}
    </View>
  );
}

function unsureText(healthy: boolean, hasNotes: boolean): string {
  if (healthy) return "Looks healthy, but the photo isn't clear enough to be sure.";
  return hasNotes
    ? 'These notes are for the most likely problem. A clearer photo may change it.'
    : 'A clearer photo may change this answer.';
}

type Props = {
  recovery?: RecoveryProps;
  view: TreatmentView;
  photoUri: string | null;
  // The plant's name, or the species of a scan that isn't saved yet.
  subject: string | null;
  scannedAt?: string;
  demo: boolean;
  // The user answered "No" to "Was this right?".
  rejected: boolean;
};

// Artboard 08 Treatment, without the parts Kindwise has no data for (see the spec).
export function TreatmentPlan({
  view,
  photoUri,
  subject,
  scannedAt,
  demo,
  rejected,
  recovery,
}: Props) {
  const insets = useSafeAreaInsets();
  const [reference, setReference] = useState(false);
  // Large text needs the full width, so the photo moves above it.
  const stacked = useWindowDimensions().fontScale > 1.3;
  const { title, healthy, unsure, natural, prevention, chemical, about, sourced } = view;
  const gentle = natural.length + prevention.length;
  const hasNotes = gentle + chemical.length > 0;
  // No product advice for a problem the user says is wrong.
  const shownChemical = rejected ? [] : chemical;
  const guidedRecovery = !healthy && !rejected && !demo ? recovery : undefined;

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
      <View testID="plan-heading" style={[styles.heading, stacked && styles.stacked]}>
        {photoUri ? (
          <Image source={{ uri: photoUri }} style={styles.photo} accessibilityLabel="Your photo" />
        ) : (
          <View style={styles.photo} />
        )}
        <View style={stacked ? styles.stretch : styles.fill}>
          {subject && <Text style={[type.caption, styles.muted]}>{subject}</Text>}
          {!healthy && <Text style={[type.label, styles.label]}>Most likely</Text>}
          <Text
            accessibilityRole="header"
            maxFontSizeMultiplier={2}
            style={[type.title, styles.text]}>
            {title}
          </Text>
          {scannedAt && (
            <Text style={[type.caption, styles.muted]}>
              From your scan on {formatDay(scannedAt)}
            </Text>
          )}
          {demo && <DemoTag full />}
          {rejected && (
            <Text style={[type.caption, styles.muted]}>
              {"You said this diagnosis wasn't right."}
            </Text>
          )}
        </View>
      </View>

      {unsure && (
        <View style={styles.unsure}>
          <Text style={[type.bodyStrong, styles.warning]}>{"We're not sure yet"}</Text>
          <Text style={[type.small, styles.text]}>
            {guidedRecovery
              ? 'Use the checks below to narrow down the cause. Hold off on products.'
              : unsureText(healthy, gentle + shownChemical.length > 0)}
          </Text>
        </View>
      )}

      {healthy ? (
        // An unsure or rejected healthy result never says there is nothing to treat.
        !unsure &&
        !rejected && (
          <View style={styles.healthy}>
            <Text accessibilityRole="header" style={[type.section, styles.healthyTitle]}>
              Nothing to treat
            </Text>
            <Text style={[type.body, styles.text]}>
              No signs of disease or pests in this photo.
            </Text>
          </View>
        )
      ) : guidedRecovery ? (
        <>
          <RecoveryCard {...guidedRecovery} photo={photoUri} />
          {sourced && <Sourced sourced={sourced} />}
          {!guidedRecovery.journal && !guidedRecovery.context.unsure && !sourced && gentle > 0 && (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Original care notes"
                accessibilityState={{ expanded: reference }}
                onPress={() => setReference((value) => !value)}
                style={styles.reference}>
                <Text style={[type.bodyStrong, styles.link]}>
                  {reference ? 'Hide original care notes' : 'Original care notes'}
                </Text>
              </Pressable>
              {reference && (
                <>
                  <Message>
                    These general notes may not apply to your plant. Follow one plan at a time.
                  </Message>
                  <CareCard title="Natural treatment" notes={natural} />
                  <CareCard title="Care and prevention" notes={prevention} />
                </>
              )}
            </>
          )}
        </>
      ) : rejected ? (
        <Message>
          Check the diagnosis again before starting care. Try a clearer photo of the whole plant.
        </Message>
      ) : (
        <>
          {!hasNotes && <Message>{"We don't have care steps for this one yet."}</Message>}
          {hasNotes && gentle === 0 && (
            <Message>{"We don't have natural steps for this one yet."}</Message>
          )}
          {/* Like chemical: no advice for a problem the user says is wrong. */}
          {sourced && !rejected && <Sourced sourced={sourced} />}
          <CareCard title="Natural treatment" notes={natural} />
          <CareCard title="Care and prevention" notes={prevention} />
          <Chemical notes={shownChemical} unsure={unsure} />
          <Text style={[type.body, styles.text, styles.check]}>
            Check again in 7 days. If new leaves still look wrong, scan again.
          </Text>
        </>
      )}

      {about && (
        <View style={styles.about}>
          <Heading>About this problem</Heading>
          <Text style={[type.caption, styles.muted]}>{about}</Text>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
  },
  topSpacer: { width: touchTarget },
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.md },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  stacked: { flexDirection: 'column', alignItems: 'flex-start' },
  fill: { flex: 1, gap: 2 },
  stretch: { alignSelf: 'stretch', gap: 2 },
  photo: { width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.photoBg },
  text: { color: colors.text },
  muted: { color: colors.textSecondary },
  label: { color: colors.textSecondary, textTransform: 'uppercase' },
  warning: { color: colors.warning },
  accent: { color: colors.accent },
  underline: { textDecorationLine: 'underline' },
  unsure: {
    padding: spacing.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.warning,
    backgroundColor: colors.warningBg,
    gap: 2,
  },
  card: {
    padding: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    gap: spacing.md,
  },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  // Centred on the first line of text.
  dot: { width: spacing.sm, height: spacing.sm, borderRadius: radius.pill, marginTop: 7 },
  noteText: { flex: 1, color: colors.text },
  chemical: { borderRadius: radius.md, backgroundColor: colors.accentTint },
  chemicalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: touchTarget,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  chemicalTitle: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg },
  chemicalBody: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg, gap: spacing.md },
  safety: {
    padding: spacing.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.warning,
    backgroundColor: colors.surface,
  },
  healthy: {
    padding: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: colors.healthyBg,
    gap: spacing.sm,
  },
  healthyTitle: { color: colors.healthy },
  about: { paddingHorizontal: spacing.xs, gap: spacing.xs },
  check: { paddingHorizontal: spacing.xs },
  reference: { minHeight: 48, justifyContent: 'center' },
  source: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { color: colors.primary, textDecorationLine: 'underline' },
});

import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { ChevronRightIcon } from '@/components/icons';
import { candidateName } from '@/diagnosis/conditions';
import { isDemoDiagnoser } from '@/diagnosis/confidence';
import { photoUri } from '@/photos/photos';
import { DemoTag } from '@/scan/components/DemoTag';
import type { PlantSummary } from '@/storage/plantsRepo';
import { colors, radius, spacing, type } from '@/theme/tokens';

import { formatDay } from '../formatDay';

// One row of My Plants. Status badges and plant detail come with the My Plants spec.
// A plant with a diagnosis is one button that opens its treatment plan.
export function PlantRow({ plant, onOpen }: { plant: PlantSummary; onOpen: () => void }) {
  const condition = plant.candidate ? candidateName(plant.candidate) : null;
  const demo = plant.diagnoserId !== null && isDemoDiagnoser(plant.diagnoserId);
  const saved = formatDay(plant.createdAt);
  const details = [plant.room, `Saved ${saved}`].filter(Boolean).join(' · ');
  const content = (
    <>
      {plant.photoPath ? (
        <Image
          source={{ uri: photoUri(plant.photoPath) }}
          style={styles.photo}
          accessibilityLabel={`Photo of ${plant.name}`}
        />
      ) : (
        <View style={styles.photo} />
      )}
      <View style={styles.text}>
        <Text style={[type.bodyStrong, styles.name]} numberOfLines={2}>
          {plant.name}
        </Text>
        <Text style={[type.small, styles.muted]}>{details}</Text>
        {condition && (
          <View style={styles.diagnosis}>
            <Text style={[type.chip, styles.condition]} numberOfLines={1}>
              {condition}
            </Text>
            {demo && <DemoTag />}
          </View>
        )}
      </View>
      {condition && <ChevronRightIcon color={colors.textSecondary} size={20} />}
    </>
  );

  if (!condition) {
    return (
      <View testID="plant-row" style={styles.row}>
        {content}
      </View>
    );
  }
  const said = [plant.name, plant.room, `saved ${saved}`, condition, demo && 'demo diagnosis'];
  return (
    <Pressable
      testID="plant-row"
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`${said.filter(Boolean).join(', ')}. Opens treatment plan`}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
  },
  pressed: { backgroundColor: colors.line },
  photo: { width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.photoBg },
  text: { flex: 1, gap: 2 },
  name: { color: colors.text, fontFamily: type.button.fontFamily },
  muted: { color: colors.textSecondary },
  diagnosis: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: 2 },
  condition: { color: colors.text },
});

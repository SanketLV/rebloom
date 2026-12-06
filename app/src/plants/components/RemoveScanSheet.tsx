import { StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/BottomSheet';
import { Button, TextButton } from '@/components/Button';
import { colors, spacing, type } from '@/theme/tokens';

// Asks before an unfinished scan goes: it may already have used one of the month's free scans, and
// removing it can't be undone (device report 2026-12-06). `ready`: a diagnosis exists and would go
// with the photo.
export function RemoveScanSheet({
  visible,
  ready,
  onCancel,
  onRemove,
}: {
  visible: boolean;
  ready: boolean;
  onCancel: () => void;
  onRemove: () => void;
}) {
  return (
    <BottomSheet visible={visible} label="Remove this scan?" onClose={onCancel} overEverything>
      <View style={styles.text}>
        <Text accessibilityRole="header" style={[type.sheetTitle, styles.title]}>
          Remove this scan?
        </Text>
        <Text style={[type.caption, styles.body]}>
          {ready
            ? 'The photo and its diagnosis will be deleted. It still counts as one of your free scans.'
            : "The photo will be deleted and this scan won't get a diagnosis."}
        </Text>
      </View>
      <Button label="Cancel" onPress={onCancel} />
      <TextButton label="Remove scan" onPress={onRemove} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  text: { gap: spacing.xs },
  title: { color: colors.text },
  body: { color: colors.textSecondary },
});

import { StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/BottomSheet';
import { Button, TextButton } from '@/components/Button';
import { colors, spacing, type } from '@/theme/tokens';

type Props = {
  visible: boolean;
  // False once the system won't show its prompt again: only Settings can help.
  canAskAgain: boolean;
  onAllow: () => void;
  onOpenSettings: () => void;
  onChoosePhoto: () => void;
  onClose: () => void;
  // The diagnosis sends the photo away (Kindwise), instead of running on the phone.
  sendsPhoto?: boolean;
};

// Kindwise's terms give it lasting rights to every photo (privacy page, "App accounts").
export const PHOTO_NOTICE = 'Your photo goes to Kindwise, which may keep, reuse and share it.';

const BLOCKED = 'Camera access is off. Turn it on in Settings, or choose a photo instead.';
const FOOTNOTE = "You can change this any time in your phone's Settings.";

// PermissionSheet artboard. It covers the camera's own caption, and its "Choose a photo instead"
// starts a scan, so it has to say where the photo goes.
export function PermissionSheet({
  visible,
  canAskAgain,
  onAllow,
  onOpenSettings,
  onChoosePhoto,
  onClose,
  sendsPhoto = false,
}: Props) {
  const where = sendsPhoto ? PHOTO_NOTICE : 'Scans run on your phone.';
  const blocked = sendsPhoto ? `${BLOCKED} ${PHOTO_NOTICE}` : BLOCKED;
  return (
    <BottomSheet visible={visible} label="Camera access" onClose={onClose}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={[type.sheetTitle, styles.center, styles.title]}>
          Rebloom needs your camera to scan leaves
        </Text>
        <Text style={[type.body, styles.center, styles.body]}>
          {canAskAgain ? where : blocked}
        </Text>
      </View>
      {canAskAgain ? (
        <Button label="Allow camera" onPress={onAllow} />
      ) : (
        <Button label="Open Settings" onPress={onOpenSettings} />
      )}
      <TextButton label="Choose a photo instead" onPress={onChoosePhoto} />
      <Text style={[type.small, styles.center, styles.body]}>{FOOTNOTE}</Text>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  header: { gap: spacing.sm },
  center: { textAlign: 'center' },
  title: { color: colors.text },
  body: { color: colors.textSecondary },
});

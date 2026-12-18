import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  BackHandler,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useReduceMotion } from '@/lib/useReduceMotion';
import { colors, radius, scrim, spacing } from '@/theme/tokens';

// Drawer timing: opening is what the user watches, closing is the app answering, so it's quicker.
const ENTER_MS = 300;
const EXIT_MS = 200;
// The iOS-like drawer curve (Ionic): fast start, long gentle settle.
const DRAWER_EASING = Easing.bezier(0.32, 0.72, 0, 1);

type Props = {
  visible: boolean;
  // Read out by screen readers when the sheet opens.
  label: string;
  onClose: () => void;
  // Off for sheets the user must answer (Back and the dimmed area do nothing).
  dismissible?: boolean;
  // Draw in a native modal layer, over everything including a tab bar. For sheets opened on a
  // tab screen, where the in-tree sheet stops above the bar. Not for sheets inside the scan modal.
  overEverything?: boolean;
  children: ReactNode;
};

// Sheet over the current screen, drawn in-tree rather than as an RN Modal:
// a Modal over the native full-screen scan modal can swallow navigation on
// iOS when a sheet button closes the sheet and navigates in the same tick.
// Render it last inside the screen, and hide the screen behind it from
// screen readers with `hiddenBehindSheet`.
export function BottomSheet({
  visible,
  label,
  onClose,
  dismissible = true,
  overEverything = false,
  children,
}: Props) {
  const insets = useSafeAreaInsets();
  const focusTarget = useRef<ComponentRef<typeof Text>>(null);
  const reduceMotion = useReduceMotion();
  const { height: windowHeight } = useWindowDimensions();
  // 0 closed, 1 open. Scrim opacity follows it; the sheet slides by its own height.
  const [progress] = useState(() => new Animated.Value(0));
  // The sheet's height once laid out; the window's until then, which is off screen either way.
  const [sheetHeight] = useState(() => new Animated.Value(windowHeight));
  // Stays true through the closing animation, so the sheet can leave before it unmounts.
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);

  // A new target retargets from wherever the sheet is, so reopening mid-close turns it around.
  // A closed sheet has nothing to animate (every screen mounts its sheets closed).
  useEffect(() => {
    if (!mounted) return;
    const animation = Animated.timing(progress, {
      toValue: visible ? 1 : 0,
      duration: visible ? ENTER_MS : EXIT_MS,
      easing: DRAWER_EASING,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished && !visible) setMounted(false);
    });
    return () => animation.stop();
  }, [visible, mounted, progress]);

  // Move screen-reader focus into the sheet as it opens, so its label is read. The event only
  // takes on an accessibility element (RN requires accessible on the receiver, and the sheet's
  // plain container View isn't one): it goes to the invisible label Text holding the title.
  useEffect(() => {
    if (visible && focusTarget.current) AccessibilityInfo.sendAccessibilityEvent(focusTarget.current, 'focus');
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (dismissible) onClose();
      return true;
    });
    return () => subscription.remove();
  }, [visible, dismissible, onClose]);

  if (!mounted) return null;
  // Reduce Motion keeps the fade and drops the movement.
  const motion = reduceMotion
    ? { opacity: progress }
    : { transform: [{ translateY: Animated.multiply(Animated.subtract(1, progress), sheetHeight) }] };
  const sheet = (
    // While closing, the sheet is on its way out: touches and screen readers go to the screen.
    <View
      testID="sheet-root"
      style={[StyleSheet.absoluteFill, { pointerEvents: visible ? 'auto' : 'none' }]}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}>
      <Animated.View testID="sheet-scrim" style={[StyleSheet.absoluteFill, { opacity: progress }]}>
        {dismissible ? (
          <Pressable
            style={[StyleSheet.absoluteFill, styles.scrim]}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close"
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.scrim]} />
        )}
      </Animated.View>
      <KeyboardAvoidingView
        style={styles.anchor}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Animated.View
          testID="sheet"
          accessibilityViewIsModal={visible}
          onLayout={(event) => sheetHeight.setValue(event.nativeEvent.layout.height)}
          style={[styles.sheet, { paddingBottom: spacing.xl + insets.bottom }, motion]}>
          <View style={styles.handle} />
          {/* The invisible node the focus event targets. No text children: the label would then
              appear twice in the tree for text queries; `accessibilityLabel` alone is read out. */}
          <Text ref={focusTarget} accessible accessibilityLabel={label} style={styles.focusLabel} />
          {children}
        </Animated.View>
      </KeyboardAvoidingView>
    </View>
  );
  if (!overEverything) return sheet;
  // Android Back reaches a modal as onRequestClose, not as hardwareBackPress.
  return (
    <Modal
      testID="sheet-modal"
      transparent
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={dismissible ? onClose : undefined}>
      {sheet}
    </Modal>
  );
}

// Spread onto the screen content behind an open sheet.
export function hiddenBehindSheet(open: boolean) {
  return {
    accessibilityElementsHidden: open,
    importantForAccessibility: open ? ('no-hide-descendants' as const) : ('auto' as const),
  };
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: scrim },
  anchor: { flex: 1, justifyContent: 'flex-end', pointerEvents: 'box-none' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg + 4,
    borderTopRightRadius: radius.lg + 4,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    gap: spacing.lg,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: colors.disabled,
  },
  // Off-screen to the eye, present to screen readers: the node the sheet's focus event targets.
  focusLabel: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
    overflow: 'hidden',
  },
});

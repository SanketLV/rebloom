import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { BottomSheet } from '../BottomSheet';

// Untyped (Flow) internal module: only its shouldUseNativeDriver switch is used here.
// @ts-expect-error no type declarations
import NativeAnimatedHelper from 'react-native/src/private/animated/NativeAnimatedHelper';

type BackListener = Parameters<typeof BackHandler.addEventListener>[1];
const pressBack = (listener: BackListener) => listener({} as Parameters<BackListener>[0]);

afterEach(() => jest.restoreAllMocks());

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

function renderSheet(props: Partial<React.ComponentProps<typeof BottomSheet>> = {}) {
  const onClose = jest.fn();
  return {
    onClose,
    view: render(
      <SafeAreaProvider initialMetrics={metrics}>
        <BottomSheet visible label="Photo tips" onClose={onClose} {...props}>
          <Text>Hold steady</Text>
        </BottomSheet>
      </SafeAreaProvider>,
    ),
  };
}

test('shows its content as a modal dialog when visible', async () => {
  const { view } = renderSheet();
  await view;
  const label = screen.getByLabelText('Photo tips');
  expect(label.props.accessible).toBe(true);
  expect(label.parent).not.toBeNull();
  expect(screen.getByText('Hold steady')).toBeOnTheScreen();
});

test('renders nothing when hidden', async () => {
  const { view } = renderSheet({ visible: false });
  await view;
  expect(screen.queryByText('Hold steady')).toBeNull();
});

test('tapping the dimmed area closes it', async () => {
  const { view, onClose } = renderSheet();
  await view;
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('Android Back closes it and is consumed', async () => {
  const listeners: BackListener[] = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    listeners.push(handler);
    return { remove: jest.fn() };
  });
  const { view, onClose } = renderSheet();
  await view;
  expect(listeners).toHaveLength(1);
  expect(pressBack(listeners[0])).toBe(true);
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('a sheet that cannot be dismissed ignores Back and the dimmed area', async () => {
  const listeners: BackListener[] = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    listeners.push(handler);
    return { remove: jest.fn() };
  });
  const { view, onClose } = renderSheet({ dismissible: false });
  await view;
  expect(pressBack(listeners[0])).toBe(true);
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  expect(onClose).not.toHaveBeenCalled();
});

test('clears the bottom safe area', async () => {
  const { view } = renderSheet();
  await view;
  const sheet = screen.getByLabelText('Photo tips').parent!;
  const style = [sheet.props.style].flat(Infinity).reduce((all, s) => ({ ...all, ...s }), {});
  expect(style.paddingBottom).toBeGreaterThanOrEqual(34);
});

// Swarm Medium 6: opening a sheet was silent for screen readers.
// CodeRabbit: the focus event only works on an accessibility element (RN needs accessible={true}
// on the receiving node) — the sheet's plain View isn't one, so iOS silently kept the old focus.
test('an opening sheet moves screen-reader focus onto its labelled element', async () => {
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  focus.mockClear();
  const view = await render(
    <SafeAreaProvider initialMetrics={metrics}>
      <BottomSheet visible={false} label="Sign out" onClose={jest.fn()}>
        <Text>Sign out?</Text>
      </BottomSheet>
    </SafeAreaProvider>,
  );
  expect(focus).not.toHaveBeenCalled();
  await view.rerender(
    <SafeAreaProvider initialMetrics={metrics}>
      <BottomSheet visible label="Sign out" onClose={jest.fn()}>
        <Text>Sign out?</Text>
      </BottomSheet>
    </SafeAreaProvider>,
  );
  expect(focus).toHaveBeenCalledTimes(1);
  const target = screen.getByLabelText('Sign out');
  expect(target.props.accessible).toBe(true);
  // Which node the focus went to, checked by props rather than instance equality: comparing two
  // ReactTestInstances structurally walks the fiber tree (cyclically) and never finishes.
  const [received, eventType] = focus.mock.calls[0] as unknown as [
    { props: { accessible?: boolean; accessibilityLabel?: string } },
    string,
  ];
  expect(eventType).toBe('focus');
  expect(received.props).toMatchObject({ accessible: true, accessibilityLabel: 'Sign out' });
  focus.mockRestore();
});

// review-animations (2026-12-18): the sheet appeared and vanished with no motion (in-tree) or
// faded in place (overEverything). It now slides up over a fading scrim and slides away before
// it unmounts.
describe('motion', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    // jest's stand-in native animation module ends native-driven animations at once without
    // moving their values. On the JS driver they run on jest's timers, so the motion is testable.
    jest.spyOn(NativeAnimatedHelper, 'shouldUseNativeDriver').mockReturnValue(false);
  });
  afterEach(() => jest.useRealTimers());

  const flat = (node: { props: { style?: unknown } }) =>
    [node.props.style].flat(Infinity).reduce<Record<string, unknown>>((all, s) => ({ ...all, ...(s as object) }), {});
  const translateY = (node: { props: { style?: unknown } }) => {
    const transform = (flat(node).transform ?? []) as Record<string, number>[];
    return transform.find((t) => 'translateY' in t)?.translateY ?? 0;
  };
  const advance = (ms: number) => act(() => jest.advanceTimersByTime(ms));

  function sheetAt(visible: boolean, extra: Partial<React.ComponentProps<typeof BottomSheet>> = {}) {
    return (
      <SafeAreaProvider initialMetrics={metrics}>
        <BottomSheet visible={visible} label="Photo tips" onClose={jest.fn()} {...extra}>
          <Text>Hold steady</Text>
        </BottomSheet>
      </SafeAreaProvider>
    );
  }

  test('opens by sliding up from below while the dimmed area fades in', async () => {
    const view = await render(sheetAt(false));
    await view.rerender(sheetAt(true));
    expect(translateY(screen.getByTestId('sheet'))).toBeGreaterThan(0);
    expect(flat(screen.getByTestId('sheet-scrim')).opacity).toBe(0);
    await advance(400);
    expect(translateY(screen.getByTestId('sheet'))).toBe(0);
    expect(flat(screen.getByTestId('sheet-scrim')).opacity).toBe(1);
  });

  test('stays on screen while it slides away, then unmounts', async () => {
    const view = await render(sheetAt(true));
    await advance(400);
    await view.rerender(sheetAt(false));
    expect(screen.getByText('Hold steady', { includeHiddenElements: true })).toBeOnTheScreen();
    await advance(300);
    expect(screen.queryByText('Hold steady', { includeHiddenElements: true })).toBeNull();
  });

  test('a leaving sheet takes no touches and is hidden from screen readers', async () => {
    const view = await render(sheetAt(true));
    await advance(400);
    await view.rerender(sheetAt(false));
    const root = screen.getByTestId('sheet-root', { includeHiddenElements: true });
    expect(flat(root).pointerEvents).toBe('none');
    expect(root.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(root.props.accessibilityElementsHidden).toBe(true);
  });

  test('reopened while leaving, it comes back and stays', async () => {
    const view = await render(sheetAt(true));
    await advance(400);
    await view.rerender(sheetAt(false));
    await advance(80);
    await view.rerender(sheetAt(true));
    await advance(1000);
    expect(screen.getByText('Hold steady')).toBeOnTheScreen();
    expect(translateY(screen.getByTestId('sheet'))).toBe(0);
  });

  test('with Reduce Motion on it fades in without moving', async () => {
    jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(true);
    const view = await render(sheetAt(false));
    await act(async () => {});
    await view.rerender(sheetAt(true));
    expect(translateY(screen.getByTestId('sheet'))).toBe(0);
    expect(flat(screen.getByTestId('sheet')).opacity).toBe(0);
    await advance(400);
    expect(flat(screen.getByTestId('sheet')).opacity).toBe(1);
  });

  test('over everything, the native modal adds no animation of its own', async () => {
    await render(sheetAt(true, { overEverything: true }));
    expect(screen.getByTestId('sheet-modal').props.animationType).toBe('none');
  });
});

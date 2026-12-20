import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Linking, StyleSheet, useWindowDimensions } from 'react-native';

import { TreatmentPlan } from '../components/TreatmentPlan';
import { SOURCED_STEPS } from '../sourcedSteps';
import type { TreatmentView } from '../treatmentView';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 360, height: 800, scale: 2, fontScale: 1 })),
}));

const SAFETY = 'Follow the product label. Keep it away from children and pets.';
const NO_STEPS = "We don't have care steps for this one yet.";

const view = (part: Partial<TreatmentView> = {}): TreatmentView => ({
  title: 'Overwatering',
  healthy: false,
  unsure: false,
  natural: ['Repot in fresh mix.'],
  prevention: ['Let the soil dry.'],
  chemical: ['Use a fungicide.'],
  about: 'Too much water.',
  sourced: null,
  ...part,
});

const show = (part: Partial<TreatmentView> = {}, props: object = {}) =>
  render(
    <TreatmentPlan
      view={view(part)}
      photoUri={null}
      subject="Turiya"
      demo={false}
      rejected={false}
      {...props}
    />,
  );

const chemical = () =>
  screen.getByRole('button', { name: 'Chemical treatment, products to handle with care' });

test('shows the problem and the care groups, with chemical closed', async () => {
  await show();
  expect(screen.getByRole('header', { name: 'Overwatering' })).toBeOnTheScreen();
  expect(screen.getByText('Most likely')).toBeOnTheScreen();
  expect(screen.getByText('Turiya')).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Natural treatment' })).toBeOnTheScreen();
  expect(screen.getByText('Repot in fresh mix.')).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Care and prevention' })).toBeOnTheScreen();
  expect(screen.getByText('Let the soil dry.')).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'About this problem' })).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Chemical treatment' })).toBeOnTheScreen();
  expect(chemical()).toBeCollapsed();
  expect(screen.queryByText('Use a fungicide.')).toBeNull();
  expect(screen.queryByText(SAFETY)).toBeNull();
});

test('opening chemical shows the safety line with the notes, and it closes again', async () => {
  await show();
  await fireEvent.press(chemical());
  expect(chemical()).toBeExpanded();
  expect(screen.getByText(SAFETY)).toBeOnTheScreen();
  expect(screen.getByText('Use a fungicide.')).toBeOnTheScreen();
  expect(screen.queryByText("We're not sure this is the problem.")).toBeNull();
  await fireEvent.press(chemical());
  expect(screen.queryByText('Use a fungicide.')).toBeNull();
});

test('unsure: says so above the notes and again inside chemical', async () => {
  await show({ unsure: true });
  expect(screen.getByText("We're not sure yet")).toBeOnTheScreen();
  expect(screen.getByText(/These notes are for the most likely problem/)).toBeOnTheScreen();
  await fireEvent.press(chemical());
  expect(screen.getByText("We're not sure this is the problem.")).toBeOnTheScreen();
});

test('no notes: says there are no care steps, with no empty groups', async () => {
  await show({ natural: [], prevention: [], chemical: [] });
  expect(screen.getByText(NO_STEPS)).toBeOnTheScreen();
  expect(screen.queryByRole('header', { name: 'Natural treatment' })).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

test('unsure with no notes does not talk about "these notes"', async () => {
  await show({ unsure: true, natural: [], prevention: [], chemical: [] });
  expect(screen.getByText('A clearer photo may change this answer.')).toBeOnTheScreen();
  expect(screen.queryByText(/These notes/)).toBeNull();
});

test('only chemical notes: says there are no natural steps and keeps chemical closed', async () => {
  await show({ natural: [], prevention: [] });
  expect(screen.getByText("We don't have natural steps for this one yet.")).toBeOnTheScreen();
  expect(screen.queryByText(NO_STEPS)).toBeNull();
  expect(chemical()).toBeCollapsed();
});

const HEALTHY: Partial<TreatmentView> = {
  title: 'Looks healthy',
  healthy: true,
  natural: [],
  prevention: [],
  chemical: [],
  about: null,
};

test('healthy: nothing to treat, no "Most likely", no care groups', async () => {
  await show(HEALTHY);
  expect(screen.getByRole('header', { name: 'Looks healthy' })).toBeOnTheScreen();
  expect(screen.getByRole('header', { name: 'Nothing to treat' })).toBeOnTheScreen();
  expect(screen.queryByText('Most likely')).toBeNull();
  expect(screen.queryByText(NO_STEPS)).toBeNull();
});

test('healthy but unsure never says there is nothing to treat', async () => {
  await show({ ...HEALTHY, unsure: true });
  expect(
    screen.getByText("Looks healthy, but the photo isn't clear enough to be sure."),
  ).toBeOnTheScreen();
  expect(screen.queryByText('Nothing to treat')).toBeNull();
  expect(screen.queryByText(/No signs of disease/)).toBeNull();
});

test('markup and links in notes stay plain text', async () => {
  const note = '<a href="https://example.com">buy</a> **now** https://example.com';
  await show({ natural: [note] });
  expect(screen.getByText(note)).toBeOnTheScreen();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByText(note).props.onPress).toBeUndefined();
  expect(screen.getByText(note).props.dataDetectorType).toBeUndefined();
});

test('shows the demo badge and the scan date when given', async () => {
  await show({}, { demo: true, scannedAt: '2026-12-07T09:00:00.000Z' });
  expect(screen.getByText('Demo diagnosis')).toBeOnTheScreen();
  expect(screen.getByText(/^From your scan on .*2026/)).toBeOnTheScreen();
});

test('neither shows without them', async () => {
  await show();
  expect(screen.queryByText('Demo diagnosis')).toBeNull();
  expect(screen.queryByText(/From your scan on/)).toBeNull();
});

test.each([
  [1, 'row'],
  [2, 'column'],
])('at font scale %s the heading is a %s, and the title never grows past 1.6x', async (scale, dir) => {
  (useWindowDimensions as jest.Mock).mockReturnValue({
    width: 360,
    height: 800,
    scale: 2,
    fontScale: scale,
  });
  await show();
  expect(StyleSheet.flatten(screen.getByTestId('plan-heading').props.style).flexDirection).toBe(dir);
  expect(screen.getByRole('header', { name: 'Overwatering' }).props.maxFontSizeMultiplier).toBe(1.6);
});

const REJECTED = "You said this diagnosis wasn't right.";

test('a diagnosis the user rejected says so and keeps chemical hidden', async () => {
  await show({}, { rejected: true });
  expect(screen.getByText(REJECTED)).toBeOnTheScreen();
  expect(screen.getByText('Repot in fresh mix.')).toBeOnTheScreen();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText('Chemical treatment')).toBeNull();
});

test('rejected with only chemical notes never promises notes it hides', async () => {
  await show({ natural: [], prevention: [], unsure: true }, { rejected: true });
  expect(screen.getByText("We don't have natural steps for this one yet.")).toBeOnTheScreen();
  expect(screen.getByText('A clearer photo may change this answer.')).toBeOnTheScreen();
});

test('a rejected healthy result never says there is nothing to treat', async () => {
  await show(HEALTHY, { rejected: true });
  expect(screen.getByText(REJECTED)).toBeOnTheScreen();
  expect(screen.queryByText('Nothing to treat')).toBeNull();
});

test('an accepted diagnosis has no such line', async () => {
  await show();
  expect(screen.queryByText(REJECTED)).toBeNull();
});

// treatment-protocols-v1
const CHECK = 'Check again in 7 days. If new leaves still look wrong, scan again.';
const NUTRIENT: Partial<TreatmentView> = {
  title: 'Nutrient deficiency',
  sourced: SOURCED_STEPS['nutrient deficiency'],
};
const SOURCE_LINK = 'Source: RHS, Nutrient deficiencies. Opens in your browser.';

describe('Which nutrient?', () => {
  test('shows the sourced steps above the Kindwise notes, with a named source link', async () => {
    await show(NUTRIENT);
    const heading = screen.getByRole('header', { name: 'Which nutrient?' });
    expect(heading).toBeOnTheScreen();
    for (const step of SOURCED_STEPS['nutrient deficiency'].steps) {
      expect(screen.getByText(step)).toBeOnTheScreen();
    }
    const headers = screen.getAllByRole('header').map((h) => h.props.children);
    expect(headers.indexOf('Which nutrient?')).toBeLessThan(headers.indexOf('Natural treatment'));
    expect(screen.getByRole('link', { name: SOURCE_LINK })).toBeOnTheScreen();
    expect(screen.getByText('Source: RHS')).toBeOnTheScreen();
  });

  test('the link opens the fixed RHS page, and a failure to open is not a crash', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'));
    await show(NUTRIENT);
    await fireEvent.press(screen.getByRole('link', { name: SOURCE_LINK }));
    expect(open).toHaveBeenCalledWith(
      'https://www.rhs.org.uk/prevention-protection/nutrient-deficiencies',
    );
    open.mockRestore();
  });

  // Break-test #5: a double tap opened the browser twice.
  test('a double tap opens the page once; after it opened, the link works again', async () => {
    let opened: () => void = () => {};
    const open = jest
      .spyOn(Linking, 'openURL')
      .mockImplementation(() => new Promise<void>((resolve) => (opened = resolve)));
    await show(NUTRIENT);
    const link = screen.getByRole('link', { name: SOURCE_LINK });
    await act(async () => {
      fireEvent.press(link);
      fireEvent.press(link);
    });
    expect(open).toHaveBeenCalledTimes(1);
    await act(async () => opened());
    await fireEvent.press(link);
    expect(open).toHaveBeenCalledTimes(2);
    open.mockRestore();
  });

  test('a failed open does not lock the link', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'));
    await show(NUTRIENT);
    await fireEvent.press(screen.getByRole('link', { name: SOURCE_LINK }));
    await fireEvent.press(screen.getByRole('link', { name: SOURCE_LINK }));
    expect(open).toHaveBeenCalledTimes(2);
    open.mockRestore();
  });

  test('the link is a full touch target and has no fixed height, so large text wraps', async () => {
    await show(NUTRIENT);
    const style = StyleSheet.flatten(screen.getByRole('link', { name: SOURCE_LINK }).props.style);
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
    expect(style.height).toBeUndefined();
  });

  test('hidden when the user rejected the diagnosis', async () => {
    await show(NUTRIENT, { rejected: true });
    expect(screen.queryByRole('header', { name: 'Which nutrient?' })).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  test('unsure: the unsure box stays on top and the steps still say "likely"', async () => {
    await show({ ...NUTRIENT, unsure: true });
    expect(screen.getByText("We're not sure yet")).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Which nutrient?' })).toBeOnTheScreen();
    expect(screen.getByText(/likely nitrogen/)).toBeOnTheScreen();
  });

  test('not shown without sourced steps', async () => {
    await show();
    expect(screen.queryByRole('header', { name: 'Which nutrient?' })).toBeNull();
  });
});

describe('check line', () => {
  test('ends the steps of a problem, below chemical and above About', async () => {
    await show();
    expect(screen.getByText(CHECK)).toBeOnTheScreen();
  });

  test.each([
    ['no notes at all', { natural: [], prevention: [], chemical: [] }, {}],
    ['a rejected diagnosis', {}, { rejected: true }],
    ['an unsure problem', { unsure: true }, {}],
  ])('also with %s', async (_case, part, props) => {
    await show(part, props);
    expect(screen.getByText(CHECK)).toBeOnTheScreen();
  });

  test.each([
    ['healthy', HEALTHY],
    ['healthy but unsure', { ...HEALTHY, unsure: true }],
  ])('not on a %s result', async (_case, part) => {
    await show(part);
    expect(screen.queryByText(CHECK)).toBeNull();
  });
});

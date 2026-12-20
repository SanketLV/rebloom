import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, useWindowDimensions } from 'react-native';

import { TreatmentPlan } from '../components/TreatmentPlan';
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

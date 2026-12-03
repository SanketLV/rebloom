import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PrivacyPage } from './PrivacyPage';

const CONTACT = 'rebloom.plant@gmail.com';

function section(name: string): HTMLElement {
  const heading = screen.getByRole('heading', { level: 2, name });
  const part = document.createElement('div');
  for (let el = heading.nextElementSibling; el && el.tagName !== 'H2'; el = el.nextElementSibling) {
    part.append(el.cloneNode(true));
  }
  return part;
}

describe('privacy page', () => {
  it('uses the project address everywhere, never a personal one', () => {
    const { container } = render(<PrivacyPage />);
    expect(container.textContent).not.toMatch(/sanketlakhani/);
    for (const link of screen.getAllByRole('link', { name: CONTACT })) {
      expect(link).toHaveAttribute('href', `mailto:${CONTACT}`);
    }
  });

  it('has an App accounts section: what is stored, who processes it, how to delete it', () => {
    render(<PrivacyPage />);
    const text = section('App accounts').textContent ?? '';
    expect(text).toMatch(/email address/);
    expect(text).toMatch(/how you signed in/);
    expect(text).toMatch(/when you created the account and when you last used it/);
    expect(text).toMatch(/Supabase/);
    // Task 25: production sends codes through Gmail SMTP, so Google is named as a processor.
    expect(text).toMatch(/sign-in codes are sent through Gmail/);
    expect(text).toMatch(/Google/);
    expect(text).toMatch(/Settings › Account › Delete account/);
    // Swarm Medium 5: Supabase's auth audit log keeps the address after a delete; say so.
    expect(text).not.toMatch(/everything stored with it, and/);
    expect(text).toMatch(/security log/);
    expect(text).toMatch(/kept on your phone/);
  });

  // kindwise-diagnosis: scan photos now leave the phone; say where, without what, and for how long.
  it('says scan photos go to Kindwise, without location, and that free scans are counted', () => {
    render(<PrivacyPage />);
    const text = section('App accounts').textContent ?? '';
    expect(text).not.toMatch(/nothing about them is sent anywhere/);
    expect(text).toMatch(/Kindwise/);
    expect(text).toMatch(/without its location/);
    expect(text).toMatch(/delete its copy/);
    expect(text).toMatch(/no email or name/);
    expect(text).toMatch(/how many free scans/);
  });

  // Kindwise terms 17.5: an irrevocable licence on every photo. Asking for deletion doesn't end it.
  it('says what Kindwise may do with a photo, and that deleting may not undo it', () => {
    render(<PrivacyPage />);
    const text = section('App accounts').textContent ?? '';
    expect(text).toMatch(/may keep your photo/);
    expect(text).toMatch(/improve and train/);
    expect(text).toMatch(/other customers/);
    expect(text).toMatch(/CC BY-SA/);
    expect(text).toMatch(/blurs faces/);
    expect(text).toMatch(/may not undo these rights/);
  });

  it('gives a way to delete an account without the app (Google Play needs it)', () => {
    render(<PrivacyPage />);
    const part = section('App accounts');
    expect(part.textContent).toMatch(/without the app/);
    expect(within(part).getByRole('link', { name: CONTACT })).toHaveAttribute('href', `mailto:${CONTACT}`);
  });
});

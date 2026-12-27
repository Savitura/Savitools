import { act, fireEvent, render, screen } from '@testing-library/react';
import { QuickstartChecklist } from '@/components/onboarding/quickstart-checklist';
import { QuickstartWidget } from '@/components/onboarding/quickstart-widget';
import { markStepComplete, ONBOARDING_STORAGE_KEY } from '@/lib/onboarding';

describe('Quickstart inspection completion (Savitura/Savitools#890)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('leaves inspect incomplete after following the inspection link', () => {
    render(
      <>
        <QuickstartChecklist />
        <QuickstartWidget />
      </>,
    );

    const links = screen.getAllByRole('link', { name: /Inspect a Stellar transaction/i });
    expect(links.length).toBe(2);
    links.forEach((link) => fireEvent.click(link));

    expect(screen.getAllByText('0/4 complete').length).toBe(2);
    expect(window.localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBeNull();
  });

  it('updates both onboarding surfaces after a successful inspection', () => {
    render(
      <>
        <QuickstartChecklist />
        <QuickstartWidget />
      </>,
    );

    act(() => {
      markStepComplete('inspect');
    });

    expect(screen.getAllByText('1/4 complete').length).toBe(2);
    expect(screen.queryByText('0/4 complete')).not.toBeInTheDocument();
  });
});

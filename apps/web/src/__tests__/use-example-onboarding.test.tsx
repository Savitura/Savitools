import { renderHook } from '@testing-library/react';
import { useExampleOnboarding } from '@/hooks/use-example-onboarding';
import { ONBOARDING_STORAGE_KEY, readProgress } from '@/lib/onboarding';

// The example hook marks a step complete when the page is opened with ?example=1. next/navigation
// is mocked so the test can choose the query string without a router.

const searchParams = new Map<string, string>();

jest.mock('next/navigation', () => ({
  useSearchParams: () => ({
    get: (key: string) => searchParams.get(key) ?? null,
  }),
}));

describe('useExampleOnboarding', () => {
  beforeEach(() => {
    searchParams.clear();
    window.localStorage.clear();
  });

  it('marks the step complete when example=1 is in the query', () => {
    searchParams.set('example', '1');
    renderHook(() => useExampleOnboarding('inspect'));
    expect(readProgress().inspect).toBe(true);
  });

  it('marks nothing when the query says nothing', () => {
    renderHook(() => useExampleOnboarding('sandbox'));
    expect(readProgress().sandbox).toBe(false);
    expect(window.localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBeNull();
  });

  it('marks nothing for other values of example', () => {
    searchParams.set('example', '0');
    renderHook(() => useExampleOnboarding('simulate'));
    expect(readProgress().simulate).toBe(false);
  });

  it('only touches the step it was given', () => {
    searchParams.set('example', '1');
    renderHook(() => useExampleOnboarding('fluxa'));
    const progress = readProgress();
    expect(progress.fluxa).toBe(true);
    expect(progress.inspect).toBe(false);
    expect(progress.sandbox).toBe(false);
    expect(progress.simulate).toBe(false);
  });
});

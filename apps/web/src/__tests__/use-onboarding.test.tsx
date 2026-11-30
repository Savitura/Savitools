import { act, renderHook } from '@testing-library/react';
import { useOnboarding } from '@/hooks/use-onboarding';
import {
  ONBOARDING_DISMISSED_KEY,
  ONBOARDING_STORAGE_KEY,
  dismissOnboarding,
  markStepComplete,
  writeProgress,
} from '@/lib/onboarding';

// The onboarding hook reads localStorage in an effect, so every test starts from an empty store and
// asserts on the hydrated state -- the initial render is deliberately the default (dismissed: true,
// hydrated: false) so the UI does not flash a banner before it knows the stored answer.

describe('useOnboarding', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('hydrates from the store on mount', () => {
    const { result } = renderHook(() => useOnboarding());
    expect(result.current.hydrated).toBe(true);
    expect(result.current.progress).toBeDefined();
  });

  it('loads stored progress rather than starting empty', () => {
    writeProgress({ inspect: true, sandbox: true, simulate: false, fluxa: false });
    const { result } = renderHook(() => useOnboarding());
    expect(result.current.progress.inspect).toBe(true);
    expect(result.current.progress.sandbox).toBe(true);
    expect(result.current.progress.simulate).toBe(false);
  });

  it('marks a step complete and persists it', () => {
    const { result } = renderHook(() => useOnboarding());
    act(() => {
      result.current.completeStep('inspect');
    });
    expect(result.current.progress.inspect).toBe(true);
    const stored = JSON.parse(window.localStorage.getItem(ONBOARDING_STORAGE_KEY) ?? '{}');
    expect(stored.inspect).toBe(true);
  });

  it('dismisses, and the dismissal survives a remount', () => {
    const first = renderHook(() => useOnboarding());
    act(() => {
      first.result.current.dismiss();
    });
    expect(first.result.current.dismissed).toBe(true);
    expect(window.localStorage.getItem(ONBOARDING_DISMISSED_KEY)).toBeTruthy();
    first.unmount();

    const second = renderHook(() => useOnboarding());
    expect(second.result.current.dismissed).toBe(true);
  });

  it('re-reads the store when another part of the page asks it to sync', () => {
    const { result } = renderHook(() => useOnboarding());
    expect(result.current.progress.fluxa).toBe(false);

    // what a separate component does: write the store, then announce the update
    act(() => {
      markStepComplete('fluxa');
      window.dispatchEvent(new Event('savitools-onboarding-update'));
    });
    expect(result.current.progress.fluxa).toBe(true);
  });

  it('notices a dismissal that happened elsewhere', () => {
    const { result } = renderHook(() => useOnboarding());
    expect(result.current.dismissed).toBe(false);

    act(() => {
      dismissOnboarding();
      window.dispatchEvent(new Event('savitools-onboarding-update'));
    });
    expect(result.current.dismissed).toBe(true);
  });
});

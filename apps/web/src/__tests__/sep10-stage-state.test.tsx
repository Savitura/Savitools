/**
 * SEP-10 debugger (#774): each stage's loading flag and error belong to that
 * stage alone. Two requests are left in flight and settled in opposite
 * orders; finishing one stage must not reset the other's button or error.
 */
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import Sep10DebuggerPage from '@/app/[locale]/sep10/page';
import { apiFetch } from '@/lib/api';

jest.mock('@/lib/api', () => ({ apiFetch: jest.fn() }));

const apiFetchMock = apiFetch as jest.MockedFunction<typeof apiFetch>;

type Deferred = { resolve: (value: unknown) => void; reject: (error: Error) => void };

/** Leaves validate and sign requests pending and returns their controls. */
async function startValidateThenSign() {
  const pending: Record<string, Deferred> = {};
  apiFetchMock.mockImplementation(
    (path: string) =>
      new Promise((resolve, reject) => {
        pending[path] = { resolve, reject };
      }) as never,
  );
  render(<Sep10DebuggerPage />);

  await userEvent.click(screen.getByRole('tab', { name: /Validate/i }));
  await userEvent.click(screen.getByLabelText('Challenge XDR'));
  await userEvent.paste('AAAA-validate');
  await userEvent.click(screen.getByRole('button', { name: 'Validate Challenge' }));
  expect(screen.getByRole('button', { name: 'Validating...' })).toBeDisabled();

  await userEvent.click(screen.getByRole('tab', { name: /Sign/i }));
  await userEvent.click(screen.getByLabelText('Challenge XDR'));
  await userEvent.paste('AAAA-sign');
  await userEvent.click(screen.getByLabelText('Client Secret Key'));
  await userEvent.paste('SSECRET');
  await userEvent.click(screen.getByRole('button', { name: 'Sign Challenge' }));
  expect(screen.getByRole('button', { name: 'Signing...' })).toBeDisabled();

  return {
    validate: pending['/sep10/validate-challenge'],
    sign: pending['/sep10/sign-challenge'],
  };
}

const showTab = (name: RegExp) => userEvent.click(screen.getByRole('tab', { name }));

describe('SEP-10 stage loading and error state', () => {
  beforeEach(() => apiFetchMock.mockReset());

  it('keeps Sign loading when the earlier Validate request finishes first', async () => {
    const { validate, sign } = await startValidateThenSign();

    await act(async () => validate.resolve({ isValid: true, checks: [] }));

    // Sign is still in flight: its button must still say so.
    expect(screen.getByRole('button', { name: 'Signing...' })).toBeDisabled();
    await showTab(/Validate/i);
    expect(screen.getByRole('button', { name: 'Validate Challenge' })).toBeEnabled();

    await act(async () => sign.resolve({ signedXdr: 'AAAA-signed' }));
    await showTab(/Sign/i);
    expect(screen.getByRole('button', { name: 'Sign Challenge' })).toBeEnabled();
  }, 20000);

  it('keeps Validate loading when the later Sign request finishes first', async () => {
    const { validate, sign } = await startValidateThenSign();

    await act(async () => sign.resolve({ signedXdr: 'AAAA-signed' }));

    expect(screen.getByRole('button', { name: 'Sign Challenge' })).toBeEnabled();
    await showTab(/Validate/i);
    expect(screen.getByRole('button', { name: 'Validating...' })).toBeDisabled();

    await act(async () => validate.resolve({ isValid: true, checks: [] }));
    expect(screen.getByRole('button', { name: 'Validate Challenge' })).toBeEnabled();
  }, 20000);

  it('shows each stage only its own error, whichever fails last', async () => {
    const { validate, sign } = await startValidateThenSign();

    await act(async () => sign.reject(new Error('Sign failed: bad secret')));
    await act(async () => validate.reject(new Error('Validate failed: expired')));

    // The later Validate failure must not wipe the earlier Sign error.
    expect(screen.getByText('Sign failed: bad secret')).toBeInTheDocument();
    expect(screen.queryByText('Validate failed: expired')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign Challenge' })).toBeEnabled();

    await showTab(/Validate/i);
    expect(screen.getByText('Validate failed: expired')).toBeInTheDocument();
    expect(screen.queryByText('Sign failed: bad secret')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Validate Challenge' })).toBeEnabled();
  }, 20000);

  it('clears only the retried stage error when that stage is retried', async () => {
    const { validate, sign } = await startValidateThenSign();
    await act(async () => validate.reject(new Error('Validate failed: expired')));
    await act(async () => sign.reject(new Error('Sign failed: bad secret')));

    // Retry Sign; while it is pending, Validate keeps its error.
    await userEvent.click(screen.getByRole('button', { name: 'Sign Challenge' }));
    expect(screen.queryByText('Sign failed: bad secret')).not.toBeInTheDocument();
    await showTab(/Validate/i);
    expect(screen.getByText('Validate failed: expired')).toBeInTheDocument();
  }, 20000);
});

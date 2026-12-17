/**
 * SEP-10 debugger: autofilling from a fetched challenge must not discard
 * edits the user makes in other forms while the request is in flight.
 */
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import Sep10DebuggerPage from '@/app/[locale]/sep10/page';
import { apiFetch } from '@/lib/api';

jest.mock('@/lib/api', () => ({ apiFetch: jest.fn() }));

const apiFetchMock = apiFetch as jest.MockedFunction<typeof apiFetch>;

describe('SEP-10 challenge autofill', () => {
  it('populates challenge fields but keeps keypairs typed while the challenge loaded', async () => {
    let respond!: (value: unknown) => void;
    apiFetchMock.mockImplementation(
      () => new Promise((resolve) => { respond = resolve; }) as never,
    );
    render(<Sep10DebuggerPage />);

    await userEvent.click(screen.getByLabelText('Anchor Domain'));
    await userEvent.paste('https://anchor.test');
    await userEvent.click(screen.getByLabelText('Client Account'));
    await userEvent.paste('GCLIENT');
    await userEvent.click(screen.getByRole('button', { name: 'Fetch Challenge' }));

    // The request is in flight: the user moves on and types a secret.
    await userEvent.click(screen.getByRole('tab', { name: /Sign/i }));
    await userEvent.click(screen.getByLabelText('Client Secret Key'));
    await userEvent.paste('SSECRET');
    await userEvent.click(screen.getByLabelText(/Client Domain Secret/));
    await userEvent.paste('SDOMAIN');

    // Controlled mocked response arrives afterwards.
    {
      await act(async () => {
        respond({
          challenge: {
            xdr: 'AAAA-challenge-xdr',
            hash: 'hash',
            networkPassphrase: 'Test SDF Network ; September 2015',
            sourceAccount: 'GSERVER',
            sequenceNumber: '0',
            fee: '100',
            operations: [],
            signatures: [],
          },
          validationChecks: [],
        });
      });
    }

    // Intended challenge field is populated…
    expect(screen.getByLabelText('Challenge XDR')).toHaveValue('AAAA-challenge-xdr');
    // …and edits made during loading are untouched.
    expect(screen.getByLabelText('Client Secret Key')).toHaveValue('SSECRET');
    expect(screen.getByLabelText(/Client Domain Secret/)).toHaveValue('SDOMAIN');

    await userEvent.click(screen.getByRole('tab', { name: /Validate/i }));
    expect(screen.getByLabelText('Challenge XDR')).toHaveValue('AAAA-challenge-xdr');
    expect(screen.getByLabelText('Server Account')).toHaveValue('GSERVER');
    expect(screen.getByLabelText('Client Account')).toHaveValue('GCLIENT');
  }, 20000);
});

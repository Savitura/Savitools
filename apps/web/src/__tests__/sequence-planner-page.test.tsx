import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import SequencePlannerPage from '@/app/[locale]/sequence-planner/page';
import { apiFetch } from '@/lib/api';

jest.mock('@/lib/api', () => ({
  apiFetch: jest.fn(),
}));

const apiFetchMock = apiFetch as jest.MockedFunction<typeof apiFetch>;

const VALID_ACCOUNT = 'GCKFBEIYTKP6JY4DOUCTNBQG2FWHUB7ETGJZ7RCDYA32U4E6T2WDDMWU';

describe('SequencePlannerPage incomplete row handling', () => {
  jest.setTimeout(15000);

  beforeEach(() => {
    jest.clearAllMocks();
    apiFetchMock.mockResolvedValue({
      plannedTransactions: [],
      conflicts: [],
      accountSequences: [],
      summary: { total: 1, valid: 1, conflicts: 0, warnings: 0 },
    });
  });

  it('flags a partially filled missing-account row in place and requires removal or correction before submitting', async () => {
    render(<SequencePlannerPage />);

    // Initial untouched placeholder does not show an incomplete error
    expect(screen.queryByText(/Missing source account/i)).not.toBeInTheDocument();
    const planButton = screen.getByRole('button', { name: /plan sequences/i });
    expect(planButton).toBeDisabled();

    // Fill first row validly
    const firstSourceInput = screen.getByPlaceholderText('GABC...');
    fireEvent.change(firstSourceInput, { target: { value: VALID_ACCOUNT } });
    expect(planButton).toBeEnabled();

    // Add second row and partially fill it (description without source account)
    fireEvent.click(screen.getByRole('button', { name: /add transaction/i }));
    const descriptionInputs = screen.getAllByPlaceholderText('Payment transaction');
    fireEvent.change(descriptionInputs[1], { target: { value: 'Refund payout' } });

    // Partially filled row is flagged in place and submission is blocked
    expect(
      screen.getByText(/Missing source account\. Enter a source account or remove this row before planning\./i),
    ).toBeInTheDocument();
    const sourceInputs = screen.getAllByPlaceholderText('GABC...');
    expect(sourceInputs[1]).toHaveAttribute('aria-invalid', 'true');
    expect(planButton).toBeDisabled();
    expect(apiFetchMock).not.toHaveBeenCalled();

    // Explicitly removing the incomplete row unblocks planning
    fireEvent.click(screen.getByRole('button', { name: /remove transaction tx-2/i }));
    expect(screen.queryByText(/Missing source account/i)).not.toBeInTheDocument();
    expect(planButton).toBeEnabled();

    fireEvent.click(planButton);
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    expect(apiFetchMock).toHaveBeenCalledWith(
      '/sequence-planner/plan',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          transactions: [
            {
              id: 'tx-1',
              sourceAccount: VALID_ACCOUNT,
              description: '',
            },
          ],
          network: 'testnet',
        }),
      }),
    );
  });

  it('allows correcting an incomplete row by entering its source account', async () => {
    render(<SequencePlannerPage />);

    const firstSourceInput = screen.getByPlaceholderText('GABC...');
    fireEvent.change(firstSourceInput, { target: { value: VALID_ACCOUNT } });

    fireEvent.click(screen.getByRole('button', { name: /add transaction/i }));
    const descriptionInputs = screen.getAllByPlaceholderText('Payment transaction');
    fireEvent.change(descriptionInputs[1], { target: { value: 'Second payment' } });

    const planButton = screen.getByRole('button', { name: /plan sequences/i });
    expect(planButton).toBeDisabled();

    // Correct the incomplete row by providing its source account
    const sourceInputs = screen.getAllByPlaceholderText('GABC...');
    fireEvent.change(sourceInputs[1], { target: { value: VALID_ACCOUNT } });

    expect(screen.queryByText(/Missing source account/i)).not.toBeInTheDocument();
    expect(planButton).toBeEnabled();

    fireEvent.click(planButton);
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse((apiFetchMock.mock.calls[0][1] as { body: string }).body);
    expect(body.transactions).toHaveLength(2);
  });

  it('clearly defines untouched placeholder behavior alongside a valid row', async () => {
    render(<SequencePlannerPage />);

    const firstSourceInput = screen.getByPlaceholderText('GABC...');
    fireEvent.change(firstSourceInput, { target: { value: VALID_ACCOUNT } });

    // Add a second row and leave it completely untouched
    fireEvent.click(screen.getByRole('button', { name: /add transaction/i }));

    expect(
      screen.getByText(/Untouched placeholder row — will be ignored unless filled in\./i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Missing source account/i)).not.toBeInTheDocument();

    const planButton = screen.getByRole('button', { name: /plan sequences/i });
    expect(planButton).toBeEnabled();

    fireEvent.click(planButton);
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse((apiFetchMock.mock.calls[0][1] as { body: string }).body);
    expect(body.transactions).toHaveLength(1);
    expect(body.transactions[0].id).toBe('tx-1');
  });
});


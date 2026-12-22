import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SandboxTool } from '@/components/tools/sandbox-tool';
import { sandboxFund, sandboxGetAccount } from '@/lib/api';

let activeNetwork = 'testnet';
jest.mock('@/lib/network-context', () => ({ useNetwork: () => ({ network: activeNetwork }) }));
jest.mock('@/components/command-palette', () => ({
  useCommandPalette: () => ({ registerContextActions: jest.fn(() => jest.fn()) }),
  ShortcutBadge: () => null,
}));
jest.mock('@/lib/recent-items', () => ({ addRecentItem: jest.fn() }));
jest.mock('@/lib/api', () => ({
  sandboxFund: jest.fn(),
  sandboxGetAccount: jest.fn(),
  sandboxSendPayment: jest.fn(),
  sandboxResetAccount: jest.fn(),
}));

const fund = sandboxFund as jest.MockedFunction<typeof sandboxFund>;
const getAccount = sandboxGetAccount as jest.MockedFunction<typeof sandboxGetAccount>;

async function generate() {
  await userEvent.click(screen.getByRole('button', { name: /generate keypair/i }));
  return (await screen.findByText(/^G[A-Z2-7]{55}$/)).textContent!;
}

describe('SandboxTool funding', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    activeNetwork = 'testnet';
  });

  it('keeps inspector results bound to the queried account', async () => {
    let resolveA: (value: any) => void = () => {};
    getAccount.mockImplementation((publicKey: string) => {
      if (publicKey === 'A') return new Promise((resolve) => { resolveA = resolve; });
      return Promise.resolve({
        publicKey: 'B',
        sequenceNumber: '2',
        balances: [{ assetType: 'native', balance: '20.0000000' }],
        signers: [],
        thresholds: { lowThreshold: 0, medThreshold: 0, highThreshold: 0 },
        flags: { authRequired: false, authRevocable: false, authImmutable: false },
      } as any);
    });

    render(<SandboxTool />);
    const input = screen.getByPlaceholderText('Enter public key');
    const lookupButton = () => input.parentElement!.querySelector('button') as HTMLButtonElement;
    await userEvent.type(input, 'A');
    await userEvent.click(lookupButton());
    await userEvent.clear(input);
    await userEvent.type(input, 'B');
    await userEvent.click(lookupButton());

    await waitFor(() => expect(screen.getByText('20.0000000')).toBeInTheDocument());
    expect(screen.getByText(/Showing result for/)).toHaveTextContent('B');
    resolveA({
      publicKey: 'A',
      sequenceNumber: '1',
      balances: [{ assetType: 'native', balance: '10.0000000' }],
      signers: [],
      thresholds: { lowThreshold: 0, medThreshold: 0, highThreshold: 0 },
      flags: { authRequired: false, authRevocable: false, authImmutable: false },
    });
    await waitFor(() => expect(screen.queryByText('10.0000000')).not.toBeInTheDocument());
    expect(screen.getByText(/Showing result for/)).toHaveTextContent('B');
  });

  it('clears results when the network changes during a delayed lookup', async () => {
    let resolveLookup: (value: any) => void = () => {};
    getAccount.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveLookup = resolve;
        }),
    );

    const { rerender } = render(<SandboxTool />);
    const input = screen.getByPlaceholderText('Enter public key');
    await userEvent.type(input, 'A');
    await userEvent.click(input.parentElement!.querySelector('button')!);

    activeNetwork = 'quickstart';
    rerender(<SandboxTool />);

    resolveLookup({
      publicKey: 'A',
      sequenceNumber: '1',
      balances: [{ assetType: 'native', balance: '10.0000000' }],
      signers: [],
      thresholds: { lowThreshold: 0, medThreshold: 0, highThreshold: 0 },
      flags: { authRequired: false, authRevocable: false, authImmutable: false },
    });
    await waitFor(() => expect(getAccount).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('10.0000000')).not.toBeInTheDocument();
  });

  it('funds the generated account on testnet and displays the confirmed balance', async () => {
    fund.mockImplementation(async (publicKey) => ({
      publicKey,
      funded: true,
      txHash: 'txhash',
      confirmationStatus: 'confirmed',
      startingBalance: '10000.0000000',
    }));
    render(<SandboxTool />);
    const publicKey = await generate();
    await userEvent.click(screen.getByRole('button', { name: /fund via friendbot/i }));
    await waitFor(() => expect(fund).toHaveBeenCalledWith(publicKey, 'testnet'));
    expect((await screen.findByText('Funded successfully!')).closest('p')).toHaveTextContent(
      '10000.0000000 XLM',
    );
    expect(screen.getByRole('link', { name: /view transaction/i })).toBeInTheDocument();
  });

  it('shows the funding error and allows a retry', async () => {
    fund.mockRejectedValueOnce(new Error('Friendbot unavailable')).mockResolvedValueOnce({
      publicKey: 'account',
      funded: true,
      txHash: null,
      confirmationStatus: 'confirmed',
      startingBalance: '10000',
    });
    render(<SandboxTool />);
    await generate();
    await userEvent.click(screen.getByRole('button', { name: /fund via friendbot/i }));
    expect(await screen.findByText(/Friendbot unavailable/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /fund via friendbot/i }));
    await waitFor(() => expect(fund).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/Funded successfully!/i)).toBeInTheDocument();
  });
});

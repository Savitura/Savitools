import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AssetControlTool } from '@/components/tools/asset-control-tool';
import {
  buildClawbackXdr,
  buildAccountFlagsXdr,
  getAssetControlFlags,
  getAssetTrustlines,
} from '@/lib/api';

jest.mock('@/lib/api', () => ({
  getAssetControlFlags: jest.fn(),
  getAssetTrustlines: jest.fn(),
  buildAccountFlagsXdr: jest.fn(),
  buildClawbackXdr: jest.fn(),
  assetControlComposerLink: jest.fn(() => '/composer?operation=setOptions'),
}));

const getFlags = getAssetControlFlags as jest.MockedFunction<typeof getAssetControlFlags>;
const getTrustlines = getAssetTrustlines as jest.MockedFunction<typeof getAssetTrustlines>;
const buildFlags = buildAccountFlagsXdr as jest.MockedFunction<typeof buildAccountFlagsXdr>;
const issuer = 'G' + 'A'.repeat(55);
const flags = {
  asset: { code: 'USDC', issuer },
  account: issuer,
  authorizationRequired: false,
  authorizationRevocable: true,
  authorizationClawbackEnabled: false,
  authorizationImmutable: false,
};

async function loadAsset(code = 'USDC', issuerValue = issuer) {
  await userEvent.type(screen.getByPlaceholderText('USDC'), code.toLowerCase());
  await userEvent.type(
    screen.getByPlaceholderText('G… (56-character Stellar public key)'),
    issuerValue,
  );
  await userEvent.click(screen.getByRole('button', { name: /load asset/i }));
}

describe('AssetControlTool', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getFlags.mockResolvedValue(flags);
    getTrustlines.mockResolvedValue({
      asset: flags.asset,
      total: 0,
      fetched: 0,
      pages: 0,
      truncated: false,
      trustlines: [],
    });
  });

  it('loads flags and builds an unsigned SetOptions preview from toggled values', async () => {
    buildFlags.mockResolvedValue({
      xdr: 'AAAA',
      network: 'testnet',
      networkPassphrase: 'Test SDF Network ; September 2015',
      sourceAccount: issuer,
      sequence: '1',
      operationType: 'setOptions',
      operation: { setFlags: 1, clearFlags: 0 },
      summary: 'Enable authorization required',
      unsigned: true,
    });
    render(<AssetControlTool />);
    await loadAsset();
    expect(await screen.findByRole('button', { name: /edit flags/i })).toBeEnabled();
    expect(getFlags).toHaveBeenCalledWith('USDC', issuer);
    // Editing the draft must not retarget an operation for the loaded asset.
    await userEvent.clear(screen.getByPlaceholderText('USDC'));
    await userEvent.type(screen.getByPlaceholderText('USDC'), 'AQUA');
    await userEvent.clear(screen.getByPlaceholderText('G… (56-character Stellar public key)'));
    await userEvent.type(screen.getByPlaceholderText('G… (56-character Stellar public key)'), 'G' + 'C'.repeat(55));
    await userEvent.click(screen.getByRole('button', { name: /edit flags/i }));
    await userEvent.click(screen.getByRole('checkbox', { name: /authorization required/i }));
    await userEvent.click(screen.getByRole('button', { name: /build setoptions xdr/i }));
    await waitFor(() =>
      expect(buildFlags).toHaveBeenCalledWith('USDC', issuer, {
        authorizationRequired: true,
        authorizationRevocable: true,
        authorizationClawbackEnabled: false,
        authorizationImmutable: false,
      }),
    );
    expect(await screen.findByText(/Enable authorization required/)).toBeInTheDocument();
  });

  it('shows load errors and prevents editing immutable flags', async () => {
    getFlags.mockRejectedValueOnce(
      Object.assign(new Error('Horizon unavailable'), { code: 'HORIZON_ERROR' }),
    );
    render(<AssetControlTool />);
    await loadAsset();
    expect(await screen.findByText(/Horizon unavailable/)).toBeInTheDocument();
    getFlags.mockResolvedValueOnce({ ...flags, authorizationImmutable: true });
    await userEvent.click(screen.getByRole('button', { name: /load asset/i }));
    expect(await screen.findByRole('button', { name: /edit flags/i })).toBeDisabled();
    expect(buildFlags).not.toHaveBeenCalled();
  });

  it('keeps a rejected clawback amount editable until the preview succeeds', async () => {
    const account = 'G' + 'B'.repeat(55);
    getTrustlines.mockResolvedValueOnce({
      asset: flags.asset,
      total: 1,
      fetched: 1,
      pages: 1,
      truncated: false,
      trustlines: [
        {
          account,
          balance: '10',
          limit: '20',
          authorized: true,
          authorizedToMaintainLiabilities: false,
          clawbackEnabled: true,
        },
      ],
    });
    const build = jest.mocked(buildClawbackXdr);
    build.mockRejectedValueOnce(new Error('Amount exceeds balance')).mockResolvedValueOnce({
      xdr: 'AAAA',
      network: 'testnet',
      networkPassphrase: 'Test SDF Network ; September 2015',
      sourceAccount: issuer,
      sequence: '1',
      operationType: 'clawback',
      operation: { amount: '5' },
      summary: 'Claw back 5 USDC',
      unsigned: true,
    });
    render(<AssetControlTool />);
    await loadAsset();
    await userEvent.click(await screen.findByRole('button', { name: 'Clawback' }));
    await userEvent.clear(screen.getByPlaceholderText('USDC'));
    await userEvent.type(screen.getByPlaceholderText('USDC'), 'AQUA');
    const amount = screen.getByPlaceholderText('amount');
    await userEvent.type(amount, '15');
    await userEvent.click(screen.getByRole('button', { name: 'Build' }));
    expect(await screen.findByText('Amount exceeds balance')).toBeInTheDocument();
    expect(amount).toHaveValue('15');
    await userEvent.clear(amount);
    await userEvent.type(amount, '5');
    await userEvent.click(screen.getByRole('button', { name: 'Build' }));
    expect(await screen.findByRole('heading', { name: 'Clawback' })).toBeInTheDocument();
    expect(build).toHaveBeenLastCalledWith('USDC', issuer, { account, amount: '5' });
    expect(screen.queryByPlaceholderText('amount')).not.toBeInTheDocument();
  });

  it('shows a build error without opening an XDR preview', async () => {
    buildFlags.mockRejectedValue(new Error('No flags changed'));
    render(<AssetControlTool />);
    await loadAsset();
    await userEvent.click(await screen.findByRole('button', { name: /edit flags/i }));
    await userEvent.click(screen.getByRole('button', { name: /build setoptions xdr/i }));
    expect(await screen.findByText('No flags changed')).toBeInTheDocument();
  });

  it('does not retain trustlines from a previous asset and retries the loaded asset', async () => {
    const assetAAccount = 'G' + 'B'.repeat(55);
    const assetBIssuer = 'G' + 'C'.repeat(55);
    const assetCIssuer = 'G' + 'D'.repeat(55);
    const flagsB = {
      ...flags,
      asset: { code: 'AQUA', issuer: assetBIssuer },
      account: assetBIssuer,
    };
    getFlags.mockResolvedValueOnce(flags).mockResolvedValueOnce(flagsB);
    getTrustlines
      .mockResolvedValueOnce({
        asset: flags.asset,
        total: 1,
        fetched: 1,
        pages: 1,
        truncated: false,
        trustlines: [
          {
            account: assetAAccount,
            balance: '10',
            limit: '20',
            authorized: true,
            authorizedToMaintainLiabilities: false,
            clawbackEnabled: true,
          },
        ],
      })
      .mockRejectedValueOnce(new Error('B trustlines unavailable'))
      .mockResolvedValueOnce({
        asset: flagsB.asset,
        total: 0,
        fetched: 0,
        pages: 0,
        truncated: false,
        trustlines: [],
      });

    render(<AssetControlTool />);
    await loadAsset();
    expect(
      await screen.findByText(`${assetAAccount.slice(0, 8)}…${assetAAccount.slice(-8)}`),
    ).toBeInTheDocument();

    await userEvent.clear(screen.getByPlaceholderText('USDC'));
    await userEvent.clear(screen.getByPlaceholderText('G… (56-character Stellar public key)'));
    await loadAsset('AQUA', assetBIssuer);

    expect(await screen.findByText(/B trustlines unavailable/)).toBeInTheDocument();
    expect(
      screen.queryByText(`${assetAAccount.slice(0, 8)}…${assetAAccount.slice(-8)}`),
    ).not.toBeInTheDocument();

    await userEvent.clear(screen.getByPlaceholderText('USDC'));
    await userEvent.clear(screen.getByPlaceholderText('G… (56-character Stellar public key)'));
    await userEvent.type(screen.getByPlaceholderText('USDC'), 'btc');
    await userEvent.type(
      screen.getByPlaceholderText('G… (56-character Stellar public key)'),
      assetCIssuer,
    );
    await userEvent.click(screen.getByRole('button', { name: /apply filters/i }));

    await waitFor(() =>
      expect(getTrustlines).toHaveBeenLastCalledWith('AQUA', assetBIssuer, expect.any(Object)),
    );
    expect(getTrustlines).toHaveBeenCalledTimes(3);
  });

  it('retires an old trustline refresh before new asset flags resolve', async () => {
    const oldAccount = 'G' + 'B'.repeat(55);
    const nextIssuer = 'G' + 'C'.repeat(55);
    type Flags = Awaited<ReturnType<typeof getAssetControlFlags>>;
    type Trustlines = Awaited<ReturnType<typeof getAssetTrustlines>>;
    let resolveOld!: (value: Trustlines) => void;
    let resolveFlags!: (value: Flags) => void;
    getTrustlines
      .mockResolvedValueOnce({
        asset: flags.asset, total: 0, fetched: 0, pages: 0,
        truncated: false, trustlines: [],
      })
      .mockReturnValueOnce(new Promise<Trustlines>((resolve) => { resolveOld = resolve; }));
    getFlags.mockResolvedValueOnce(flags)
      .mockReturnValueOnce(new Promise<Flags>((resolve) => { resolveFlags = resolve; }));

    render(<AssetControlTool />);
    await loadAsset();
    await userEvent.click(await screen.findByRole('button', { name: /apply filters/i }));
    await userEvent.clear(screen.getByPlaceholderText('USDC'));
    await userEvent.clear(screen.getByPlaceholderText('G… (56-character Stellar public key)'));
    await loadAsset('AQUA', nextIssuer);

    await act(async () => {
      resolveOld({
        asset: flags.asset, total: 1, fetched: 1, pages: 1, truncated: false,
        trustlines: [{
          account: oldAccount, balance: '10', limit: '20', authorized: true,
          authorizedToMaintainLiabilities: false, clawbackEnabled: true,
        }],
      });
    });
    const shortened = `${oldAccount.slice(0, 8)}…${oldAccount.slice(-8)}`;
    expect(screen.queryByText(shortened)).not.toBeInTheDocument();
    const nextFlags = { ...flags, asset: { code: 'AQUA', issuer: nextIssuer }, account: nextIssuer };
    getTrustlines.mockResolvedValueOnce({
      asset: nextFlags.asset, total: 0, fetched: 0, pages: 0,
      truncated: false, trustlines: [],
    });
    await act(async () => { resolveFlags(nextFlags); });
    expect(screen.queryByText(shortened)).not.toBeInTheDocument();
    expect(getTrustlines).toHaveBeenLastCalledWith('AQUA', nextIssuer, expect.any(Object));
  });

  it('only shows Copied after clipboard write succeeds and reports failures', async () => {
    buildFlags.mockResolvedValue({
      xdr: 'AAAA',
      network: 'testnet',
      networkPassphrase: 'Test SDF Network ; September 2015',
      sourceAccount: issuer,
      sequence: '1',
      operationType: 'setOptions',
      operation: { setFlags: 1, clearFlags: 0 },
      summary: 'Enable authorization required',
      unsigned: true,
    });
    const writeText = jest.fn();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    render(<AssetControlTool />);
    await loadAsset();
    await userEvent.click(await screen.findByRole('button', { name: /edit flags/i }));
    await userEvent.click(screen.getByRole('checkbox', { name: /authorization required/i }));
    await userEvent.click(screen.getByRole('button', { name: /build setoptions xdr/i }));
    expect(await screen.findByText(/Enable authorization required/)).toBeInTheDocument();

    let resolveCopy: () => void = () => {};
    writeText.mockImplementationOnce(() => new Promise<void>((resolve) => { resolveCopy = resolve; }));
    await userEvent.click(screen.getByRole('button', { name: 'Copy XDR' }));
    expect(screen.getByRole('button', { name: 'Copy XDR' })).toBeInTheDocument();
    resolveCopy();
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();

    writeText.mockRejectedValueOnce(new Error('denied'));
    await userEvent.click(screen.getByRole('button', { name: 'Copied' }));
    expect(await screen.findByText(/Clipboard copy failed: denied/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy XDR' })).toBeInTheDocument();
  });

  it('does not apply a completed copy from a replaced preview', async () => {
    const buildClawback = jest.mocked(buildClawbackXdr);
    buildFlags.mockResolvedValue({
      xdr: 'FIRST',
      network: 'testnet',
      networkPassphrase: 'Test SDF Network ; September 2015',
      sourceAccount: issuer,
      sequence: '1',
      operationType: 'setOptions',
      operation: { setFlags: 1, clearFlags: 0 },
      summary: 'Enable authorization required',
      unsigned: true,
    });
    buildClawback.mockResolvedValue({
      xdr: 'SECOND',
      network: 'testnet',
      networkPassphrase: 'Test SDF Network ; September 2015',
      sourceAccount: issuer,
      sequence: '2',
      operationType: 'clawback',
      operation: { amount: '1' },
      summary: 'Claw back 1 USDC',
      unsigned: true,
    });
    const account = 'G' + 'B'.repeat(55);
    getTrustlines.mockResolvedValueOnce({
      asset: flags.asset, total: 1, fetched: 1, pages: 1, truncated: false,
      trustlines: [{
        account, balance: '10', limit: '20', authorized: true,
        authorizedToMaintainLiabilities: false, clawbackEnabled: true,
      }],
    });
    let resolveFirstCopy: () => void = () => {};
    const writeText = jest.fn().mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveFirstCopy = resolve; }),
    );
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    render(<AssetControlTool />);
    await loadAsset();
    await userEvent.click(await screen.findByRole('button', { name: /edit flags/i }));
    await userEvent.click(screen.getByRole('checkbox', { name: /authorization required/i }));
    await userEvent.click(screen.getByRole('button', { name: /build setoptions xdr/i }));
    expect(await screen.findByText(/Enable authorization required/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Copy XDR' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Clawback' }));
    await userEvent.type(screen.getByPlaceholderText('amount'), '1');
    await userEvent.click(screen.getByRole('button', { name: 'Build' }));
    expect(await screen.findByRole('heading', { name: 'Clawback' })).toBeInTheDocument();
    resolveFirstCopy();
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Copy XDR' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copied' })).not.toBeInTheDocument();
  });
});

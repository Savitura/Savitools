import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { PlaygroundTool } from '@/components/playground/playground-tool';
import { fetchPlaygroundSpec, listPlaygroundApiKeys } from '@/lib/api';

// Pending and failed spec loads keep the provider switch on the page (#785).

jest.mock('@/lib/api', () => ({
  fetchPlaygroundSpec: jest.fn(),
  proxyPlaygroundRequest: jest.fn(),
  listPlaygroundApiKeys: jest.fn(),
  savePlaygroundApiKey: jest.fn(),
  deletePlaygroundApiKey: jest.fn(),
}));

const mockedFetchSpec = jest.mocked(fetchPlaygroundSpec);

type SpecResult = Awaited<ReturnType<typeof fetchPlaygroundSpec>>;

const crowdpaySpec: SpecResult = {
  provider: 'crowdpay',
  spec: { paths: { '/campaigns': { get: { summary: 'List campaigns' } } } },
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(listPlaygroundApiKeys).mockResolvedValue([]);
});

const providerButton = (name: RegExp) => screen.getByRole('button', { name });

it('lets the user switch to CrowdPay while the Fluxa spec is still loading', async () => {
  mockedFetchSpec.mockImplementation((provider) =>
    provider === 'fluxa' ? new Promise<SpecResult>(() => {}) : Promise.resolve(crowdpaySpec),
  );

  render(<PlaygroundTool />);

  const status = await screen.findByRole('status');
  expect(status).toHaveTextContent(/loading api specification/i);
  expect(providerButton(/fluxa/i)).toBeInTheDocument();

  await act(async () => {
    fireEvent.click(providerButton(/crowdpay/i));
  });

  expect(mockedFetchSpec).toHaveBeenLastCalledWith('crowdpay');
  expect(await screen.findByText('/campaigns')).toBeInTheDocument();
  expect(screen.queryByText(/loading api specification/i)).not.toBeInTheDocument();
});

it('keeps the provider switch and a keyboard-reachable Retry after the Fluxa spec fails', async () => {
  mockedFetchSpec.mockImplementation((provider) =>
    provider === 'fluxa'
      ? Promise.reject(new Error('Network down'))
      : Promise.resolve(crowdpaySpec),
  );

  render(<PlaygroundTool />);

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Failed to load the Fluxa API specification. Network down');

  const retry = within(alert).getByRole('button', { name: 'Retry' });
  // A native, enabled button with no negative tabindex is in the tab order.
  expect(retry.tagName).toBe('BUTTON');
  expect(retry).toBeEnabled();
  expect(retry).not.toHaveAttribute('tabindex', '-1');
  retry.focus();
  expect(retry).toHaveFocus();

  // The provider buttons are still there and still native buttons.
  const crowdpay = providerButton(/crowdpay/i);
  expect(crowdpay.tagName).toBe('BUTTON');
  crowdpay.focus();
  expect(crowdpay).toHaveFocus();

  await act(async () => {
    fireEvent.click(crowdpay);
  });

  expect(await screen.findByText('/campaigns')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('retries the failed provider from the error state without leaving the page', async () => {
  mockedFetchSpec.mockRejectedValueOnce(new Error('Timeout')).mockResolvedValueOnce({
    provider: 'fluxa',
    spec: { paths: { '/v1/fx/rates': { get: { summary: 'Get exchange rate' } } } },
  });

  render(<PlaygroundTool />);

  const alert = await screen.findByRole('alert');
  expect(providerButton(/fluxa/i)).toBeInTheDocument();

  await act(async () => {
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
  });

  expect(mockedFetchSpec).toHaveBeenCalledTimes(2);
  expect(mockedFetchSpec).toHaveBeenLastCalledWith('fluxa');
  expect(await screen.findByText('/v1/fx/rates')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

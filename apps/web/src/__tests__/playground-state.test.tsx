import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PlaygroundTool } from '@/components/playground/playground-tool';
import {
  fetchPlaygroundSpec,
  listPlaygroundApiKeys,
  proxyPlaygroundRequest,
} from '@/lib/api';

jest.mock('@/lib/api', () => ({
  fetchPlaygroundSpec: jest.fn(),
  proxyPlaygroundRequest: jest.fn(),
  listPlaygroundApiKeys: jest.fn(),
  savePlaygroundApiKey: jest.fn(),
  deletePlaygroundApiKey: jest.fn(),
}));

const mockedFetchSpec = jest.mocked(fetchPlaygroundSpec);
const mockedProxy = jest.mocked(proxyPlaygroundRequest);
const mockedListKeys = jest.mocked(listPlaygroundApiKeys);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function specWithPaths(paths: Record<string, unknown>) {
  return { provider: 'fluxa' as const, spec: { paths } };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedListKeys.mockResolvedValue([]);
  mockedProxy.mockResolvedValue({
    status: 200,
    headers: {},
    body: { ok: true },
    latencyMs: 10,
  });
});

it('ignores out-of-order specification responses when switching providers (Issue 741)', async () => {
  const fluxaSpec = deferred<Awaited<ReturnType<typeof fetchPlaygroundSpec>>>();
  const crowdpaySpec = deferred<Awaited<ReturnType<typeof fetchPlaygroundSpec>>>();

  mockedFetchSpec.mockImplementation((provider) =>
    provider === 'fluxa' ? fluxaSpec.promise : crowdpaySpec.promise,
  );

  render(<PlaygroundTool />);
  expect(await screen.findByText(/loading api specification/i)).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: /crowdpay/i }));

  await act(async () => {
    crowdpaySpec.resolve({
      provider: 'crowdpay',
      spec: { paths: { '/crowd': { get: { summary: 'Crowd endpoint' } } } },
    });
  });

  expect(await screen.findByText('/crowd')).toBeInTheDocument();
  expect(screen.queryByText(/loading api specification/i)).not.toBeInTheDocument();

  // The earlier Fluxa response resolves last and must be ignored.
  await act(async () => {
    fluxaSpec.resolve({
      provider: 'fluxa',
      spec: { paths: { '/fluxa': { get: { summary: 'Fluxa endpoint' } } } },
    });
  });

  expect(screen.getByText('/crowd')).toBeInTheDocument();
  expect(screen.queryByText('/fluxa')).not.toBeInTheDocument();
  expect(screen.queryByText(/loading api specification/i)).not.toBeInTheDocument();
});

it('keeps an in-flight response off the newly selected endpoint but records it in history (Issue 742)', async () => {
  mockedFetchSpec.mockResolvedValue(
    specWithPaths({
      '/a': { get: { summary: 'Endpoint A' } },
      '/b': { get: { summary: 'Endpoint B' } },
    }),
  );

  const pending = deferred<Awaited<ReturnType<typeof proxyPlaygroundRequest>>>();
  mockedProxy.mockReturnValue(pending.promise);

  render(<PlaygroundTool />);
  fireEvent.click(await screen.findByRole('button', { name: /^get\s*\/a$/i }));
  fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

  const signal = mockedProxy.mock.calls[0][1];

  // Switch endpoints while the request is still pending.
  fireEvent.click(screen.getByRole('button', { name: /^get\s*\/b$/i }));
  expect(signal?.aborted).toBe(true);

  await act(async () => {
    pending.resolve({ status: 201, headers: {}, body: { stale: true }, latencyMs: 55 });
  });

  expect(screen.queryByText(/stale/)).not.toBeInTheDocument();
  expect(
    await screen.findByRole('button', { name: /get.*\/a.*201/i }),
  ).toBeInTheDocument();
});

it('does not show a failed in-flight request on the newly selected endpoint (Issue 742)', async () => {
  mockedFetchSpec.mockResolvedValue(
    specWithPaths({
      '/a': { get: { summary: 'Endpoint A' } },
      '/b': { get: { summary: 'Endpoint B' } },
    }),
  );

  const pending = deferred<Awaited<ReturnType<typeof proxyPlaygroundRequest>>>();
  mockedProxy.mockReturnValue(pending.promise);

  render(<PlaygroundTool />);
  fireEvent.click(await screen.findByRole('button', { name: /^get\s*\/a$/i }));
  fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

  fireEvent.click(screen.getByRole('button', { name: /^get\s*\/b$/i }));

  await act(async () => {
    pending.reject(new Error('boom'));
  });

  expect(screen.queryByText(/boom/)).not.toBeInTheDocument();
});

it('isolates request drafts when switching between methods on the same path (Issue 740)', async () => {
  mockedFetchSpec.mockResolvedValue(
    specWithPaths({
      '/items': {
        post: {
          summary: 'Create item',
          requestBody: { content: { 'application/json': { schema: { type: 'object' } } } },
          parameters: [
            { name: 'search', in: 'query', schema: { type: 'string' }, description: 'search term' },
          ],
        },
        put: {
          summary: 'Replace item',
          requestBody: { content: { 'application/json': { schema: { type: 'object' } } } },
        },
      },
    }),
  );

  render(<PlaygroundTool />);

  fireEvent.click(await screen.findByRole('button', { name: /^pos\s*\/items$/i }));
  fireEvent.change(screen.getByPlaceholderText(/\{ "key": "value" \}/), {
    target: { value: '{"leak":true}' },
  });
  fireEvent.change(screen.getByPlaceholderText('search term'), {
    target: { value: 'secret-query' },
  });
  fireEvent.click(screen.getByRole('button', { name: /add header/i }));
  fireEvent.change(screen.getByPlaceholderText('Header-Name'), {
    target: { value: 'X-Secret' },
  });
  fireEvent.change(screen.getByPlaceholderText('value'), {
    target: { value: 'top-secret' },
  });

  // Switch to the other method on the same path.
  fireEvent.click(screen.getByRole('button', { name: /^put\s*\/items$/i }));
  expect(screen.getByPlaceholderText(/\{ "key": "value" \}/)).toHaveValue('');

  fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

  await waitFor(() => expect(mockedProxy).toHaveBeenCalledTimes(1));
  expect(mockedProxy).toHaveBeenCalledWith(
    {
      provider: 'fluxa',
      method: 'PUT',
      path: '/items',
      query: undefined,
      body: undefined,
      headers: undefined,
    },
    expect.any(AbortSignal),
  );
});

it('restores the original provider and operation from history without sending or secrets (Issue 743)', async () => {
  const paymentsSpec = {
    paths: {
      '/payments': {
        post: {
          summary: 'Create payment',
          requestBody: { content: { 'application/json': { schema: { type: 'object' } } } },
        },
      },
    },
  };
  mockedFetchSpec.mockImplementation(async (provider) => ({
    provider,
    spec: paymentsSpec,
  }));

  render(<PlaygroundTool />);

  fireEvent.click(await screen.findByRole('button', { name: /^pos\s*\/payments$/i }));
  fireEvent.change(screen.getByPlaceholderText(/\{ "key": "value" \}/), {
    target: { value: '{"secret":"s3cr3t"}' },
  });
  fireEvent.click(screen.getByRole('button', { name: /add header/i }));
  fireEvent.change(screen.getByPlaceholderText('Header-Name'), {
    target: { value: 'Authorization' },
  });
  fireEvent.change(screen.getByPlaceholderText('value'), {
    target: { value: 'Bearer top-secret' },
  });
  fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

  await screen.findByRole('button', {
    name: /\/payments.*200/i,
  });
  expect(mockedProxy).toHaveBeenCalledTimes(1);

  // Move to the other provider, which exposes the same method/path.
  fireEvent.click(screen.getByRole('button', { name: /crowdpay/i }));
  await waitFor(() => expect(mockedFetchSpec).toHaveBeenCalledWith('crowdpay'));
  await waitFor(() =>
    expect(screen.queryByText(/loading api specification/i)).not.toBeInTheDocument(),
  );
  await screen.findByRole('button', { name: /^pos\s*\/payments$/i });

  // Selecting the history entry returns to Fluxa and the POST operation.
  fireEvent.click(
    await screen.findByRole('button', { name: /\/payments.*200/i }),
  );

  await screen.findByRole('button', { name: /^send$/i });
  expect(mockedFetchSpec).toHaveBeenLastCalledWith('fluxa');
  expect(mockedProxy).toHaveBeenCalledTimes(1);

  // Drafts and secrets from the original request are not restored.
  expect(screen.getByPlaceholderText(/\{ "key": "value" \}/)).toHaveValue('');
  expect(screen.queryByPlaceholderText('Header-Name')).not.toBeInTheDocument();
});

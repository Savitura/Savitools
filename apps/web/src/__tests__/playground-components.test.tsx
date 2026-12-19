import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CopyCurlButton } from '@/components/playground/copy-curl-button';
import { EndpointBrowser } from '@/components/playground/endpoint-browser';
import { KeyManager } from '@/components/playground/key-manager';
import { PlaygroundTool } from '@/components/playground/playground-tool';
import { RequestBuilder } from '@/components/playground/request-builder';
import { ResponsePanel } from '@/components/playground/response-panel';
import {
  deletePlaygroundApiKey,
  fetchPlaygroundSpec,
  listPlaygroundApiKeys,
  proxyPlaygroundRequest,
  savePlaygroundApiKey,
} from '@/lib/api';

jest.mock('@/lib/api', () => ({
  deletePlaygroundApiKey: jest.fn(),
  fetchPlaygroundSpec: jest.fn(),
  listPlaygroundApiKeys: jest.fn(),
  proxyPlaygroundRequest: jest.fn(),
  savePlaygroundApiKey: jest.fn(),
}));

it('selects an endpoint from the provider specification', () => {
  const onSelect = jest.fn();
  render(
    <EndpointBrowser
      spec={{ paths: { '/accounts': { get: { summary: 'List accounts' } } } }}
      selectedEndpoint={null}
      onSelect={onSelect}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /get.*\/accounts/i }));
  expect(onSelect).toHaveBeenCalledWith(
    expect.objectContaining({ method: 'GET', path: '/accounts' }),
  );
});

it('labels endpoint search and announces endpoint group expansion state', async () => {
  const user = userEvent.setup();
  render(
    <EndpointBrowser
      spec={{
        paths: {
          '/accounts': { get: { summary: 'List accounts', tags: ['Accounts'] } },
          '/payments': { get: { summary: 'List payments', tags: ['Payments'] } },
        },
      }}
      selectedEndpoint={null}
      onSelect={jest.fn()}
    />,
  );

  const filter = screen.getByRole('textbox', { name: 'Filter endpoints' });
  await user.tab();
  expect(filter).toHaveFocus();

  const accountsButton = screen.getByRole('button', { name: /Accounts/ });
  const groupId = accountsButton.getAttribute('aria-controls');
  expect(groupId).toBeTruthy();
  const group = document.getElementById(groupId!);
  expect(group).toHaveAttribute('role', 'group');
  expect(group).toHaveAttribute('aria-label', 'Accounts endpoints');
  expect(accountsButton).toHaveAttribute('aria-expanded', 'false');

  await user.tab();
  expect(accountsButton).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(accountsButton).toHaveAttribute('aria-expanded', 'true');
  expect(group).not.toHaveAttribute('hidden');

  await user.keyboard('{Enter}');
  expect(accountsButton).toHaveAttribute('aria-expanded', 'false');
  expect(group).toHaveAttribute('hidden');
});

it('auto-opens a single matching tag on fresh search but allows explicit collapse while search is unchanged', () => {
  render(
    <EndpointBrowser
      spec={{
        paths: {
          '/accounts': { get: { tags: ['Accounts'], summary: 'List accounts' } },
          '/payments': { post: { tags: ['Payments'], summary: 'Create payment' } },
        },
      }}
      selectedEndpoint={null}
      onSelect={jest.fn()}
    />,
  );

  const searchInput = screen.getByPlaceholderText(/filter endpoints/i);
  expect(screen.getByRole('button', { name: /^accounts/i })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect(screen.getByRole('button', { name: /^payments/i })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect(screen.queryByRole('button', { name: /\/payments/i })).not.toBeInTheDocument();

  // Narrowing to one matching tag auto-opens that lone group.
  fireEvent.change(searchInput, { target: { value: 'pay' } });
  const paymentsToggle = screen.getByRole('button', { name: /^payments/i });
  expect(screen.queryByRole('button', { name: /^accounts/i })).not.toBeInTheDocument();
  expect(paymentsToggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: /\/payments/i })).toBeInTheDocument();

  // Explicit collapse while the search query is unchanged.
  fireEvent.click(paymentsToggle);
  expect(paymentsToggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('button', { name: /\/payments/i })).not.toBeInTheDocument();

  // Explicit re-expand while the search query is unchanged.
  fireEvent.click(paymentsToggle);
  expect(paymentsToggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: /\/payments/i })).toBeInTheDocument();

  // Collapse again, then enter a new search still yielding the same lone tag.
  fireEvent.click(paymentsToggle);
  expect(paymentsToggle).toHaveAttribute('aria-expanded', 'false');

  fireEvent.change(searchInput, { target: { value: 'payments' } });
  expect(screen.getByRole('button', { name: /^payments/i })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  expect(screen.getByRole('button', { name: /\/payments/i })).toBeInTheDocument();

  // Collapse again, then clear search and search again without stale collapsed state.
  fireEvent.click(screen.getByRole('button', { name: /^payments/i }));
  expect(screen.getByRole('button', { name: /^payments/i })).toHaveAttribute(
    'aria-expanded',
    'false',
  );

  fireEvent.change(searchInput, { target: { value: '' } });
  expect(screen.getByRole('button', { name: /^accounts/i })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect(screen.getByRole('button', { name: /^payments/i })).toHaveAttribute(
    'aria-expanded',
    'false',
  );

  fireEvent.change(searchInput, { target: { value: 'pay' } });
  expect(screen.getByRole('button', { name: /^payments/i })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  expect(screen.getByRole('button', { name: /\/payments/i })).toBeInTheDocument();

  // Switching directly from a collapsed lone tag to another lone tag auto-opens it.
  fireEvent.click(screen.getByRole('button', { name: /^payments/i }));
  expect(screen.getByRole('button', { name: /^payments/i })).toHaveAttribute(
    'aria-expanded',
    'false',
  );

  fireEvent.change(searchInput, { target: { value: 'acc' } });
  expect(screen.getByRole('button', { name: /^accounts/i })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  expect(screen.getByRole('button', { name: /\/accounts/i })).toBeInTheDocument();
});

it('allows collapsing and re-expanding a spec that only has one tag group', () => {
  render(
    <EndpointBrowser
      spec={{
        paths: {
          '/accounts': { get: { tags: ['Accounts'], summary: 'List accounts' } },
        },
      }}
      selectedEndpoint={null}
      onSelect={jest.fn()}
    />,
  );

  const accountsToggle = screen.getByRole('button', { name: /^accounts/i });
  expect(accountsToggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: /\/accounts/i })).toBeInTheDocument();

  fireEvent.click(accountsToggle);
  expect(accountsToggle).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('button', { name: /\/accounts/i })).not.toBeInTheDocument();

  fireEvent.click(accountsToggle);
  expect(accountsToggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: /\/accounts/i })).toBeInTheDocument();

  fireEvent.click(accountsToggle);
  expect(accountsToggle).toHaveAttribute('aria-expanded', 'false');

  fireEvent.change(screen.getByPlaceholderText(/filter endpoints/i), { target: { value: 'acc' } });
  expect(accountsToggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: /\/accounts/i })).toBeInTheDocument();
});

it('copies encoded query parameters and uses a placeholder for authorization', async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    render(
      <CopyCurlButton
        method="GET"
        path="/accounts"
        provider="fluxa"
        useAuth
        queryParams={{ q: 'one two' }}
        headers={{ authorization: 'private-test-value' }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Copy as cURL' }));
    expect(await screen.findByRole('button', { name: 'Copied!' })).toBeInTheDocument();
    const command = writeText.mock.calls[0][0];
    expect(command).toContain('/accounts?q=one+two');
    expect(command).toContain('Authorization: Bearer $API_KEY');
    expect(command).not.toContain('private-test-value');
  } finally {
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

it('creates and revokes a provider key', async () => {
  const key = {
    id: 'key-1',
    label: 'Sandbox',
    provider: 'fluxa' as const,
    maskedKey: '•••123',
    createdAt: '',
  };
  jest
    .mocked(listPlaygroundApiKeys)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([key])
    .mockResolvedValueOnce([]);
  render(<KeyManager provider="fluxa" />);
  fireEvent.click(screen.getByRole('button', { name: 'Add API key' }));
  await screen.findByText(/no keys stored/i);
  fireEvent.click(screen.getByRole('button', { name: 'Add new key' }));
  fireEvent.change(screen.getByPlaceholderText(/key label/i), { target: { value: ' Sandbox ' } });
  fireEvent.change(screen.getByPlaceholderText(/paste your fluxa/i), {
    target: { value: ' example-key ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save Key' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Revoke Sandbox' }));
  expect(savePlaygroundApiKey).toHaveBeenCalledWith('fluxa', 'Sandbox', 'example-key');
  expect(deletePlaygroundApiKey).toHaveBeenCalledWith('key-1');
  await waitFor(() => expect(screen.queryByText('Sandbox')).not.toBeInTheDocument());
});

it('shows the response body, headers, status and latency with accessible tab state', () => {
  render(
    <ResponsePanel
      error={null}
      response={{
        status: 200,
        latencyMs: 42,
        body: { ok: true },
        headers: { 'x-request-id': 'abc' },
      }}
    />,
  );
  expect(screen.getByText('200')).toBeInTheDocument();
  expect(screen.getByText('42ms')).toBeInTheDocument();

  const bodyTab = screen.getByRole('tab', { name: 'Body' });
  const headersTab = screen.getByRole('tab', { name: 'Headers' });
  expect(bodyTab).toHaveAttribute('aria-selected', 'true');
  expect(headersTab).toHaveAttribute('aria-selected', 'false');
  expect(screen.getByRole('tabpanel')).toHaveTextContent(/"ok": true/);

  fireEvent.click(headersTab);
  expect(bodyTab).toHaveAttribute('aria-selected', 'false');
  expect(headersTab).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tabpanel')).toHaveTextContent(/x-request-id/);
  expect(screen.getByRole('tabpanel')).toHaveTextContent(/abc/);
});

it('announces a newly failed request once without stealing focus', async () => {
  const { rerender } = render(
    <div>
      <button type="button">Keep focus</button>
      <ResponsePanel error={null} response={null} />
    </div>,
  );

  const focusButton = screen.getByRole('button', { name: 'Keep focus' });
  focusButton.focus();
  expect(document.activeElement).toBe(focusButton);

  const assertiveRegion = screen.getByTestId('async-status-assertive');
  expect(assertiveRegion).toHaveAttribute('role', 'alert');
  expect(assertiveRegion).toHaveAttribute('aria-live', 'assertive');
  expect(assertiveRegion).toBeEmptyDOMElement();

  rerender(
    <div>
      <button type="button">Keep focus</button>
      <ResponsePanel error="Upstream gateway timeout" response={null} />
    </div>,
  );

  expect(assertiveRegion).toHaveTextContent('Request Failed: Upstream gateway timeout');
  expect(document.activeElement).toBe(focusButton);

  const mutations: MutationRecord[] = [];
  const observer = new MutationObserver((records) => mutations.push(...records));
  observer.observe(assertiveRegion, { childList: true, characterData: true, subtree: true });

  rerender(
    <div>
      <button type="button">Keep focus</button>
      <ResponsePanel error="Upstream gateway timeout" response={null} />
    </div>,
  );
  await act(async () => {
    await Promise.resolve();
  });

  expect(mutations).toHaveLength(0);
  observer.disconnect();
});

it('blocks Send when required path or query parameters are missing, while allowing optional blanks', () => {
  const onSend = jest.fn();
  render(
    <RequestBuilder
      method="GET"
      path="/accounts/{accountId}/payments"
      parameters={[
        { name: 'accountId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'asset', in: 'query', required: true, description: 'Asset code' },
        { name: 'cursor', in: 'query', required: false, description: 'Pagination cursor' },
      ]}
      hasBody={false}
      useAuth={false}
      onUseAuthChange={jest.fn()}
      onSend={onSend}
      loading={false}
    />,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(onSend).not.toHaveBeenCalled();

  const accountInput = screen.getByLabelText(/accountId/i);
  const assetInput = screen.getByLabelText(/asset/i);
  const cursorInput = screen.getByLabelText(/cursor/i);

  expect(accountInput).toHaveAttribute('aria-invalid', 'true');
  expect(assetInput).toHaveAttribute('aria-invalid', 'true');
  expect(cursorInput).not.toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByText('accountId is required')).toBeInTheDocument();
  expect(screen.getByText('asset is required')).toBeInTheDocument();

  fireEvent.change(accountInput, { target: { value: 'GABC123' } });
  expect(screen.queryByText('accountId is required')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(onSend).not.toHaveBeenCalled();
  expect(screen.getByText('asset is required')).toBeInTheDocument();

  fireEvent.change(assetInput, { target: { value: 'USDC' } });
  expect(screen.queryByText('asset is required')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(onSend).toHaveBeenCalledWith({
    pathParams: { accountId: 'GABC123' },
    queryParams: { asset: 'USDC' },
    body: '',
    headers: {},
  });
});

it('stacks the playground endpoint browser above the request panel on narrow viewports and keeps desktop sidebar classes', async () => {
  jest.mocked(fetchPlaygroundSpec).mockResolvedValueOnce({
    provider: 'fluxa',
    spec: {
      paths: {
        '/accounts/{id}': {
          get: {
            summary: 'Get account details',
            parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
          },
        },
      },
    },
  });
  jest.mocked(proxyPlaygroundRequest).mockResolvedValueOnce({
    status: 200,
    latencyMs: 15,
    body: { ok: true },
    headers: {},
  });

  const { container } = render(<PlaygroundTool />);

  const endpointButton = await screen.findByRole('button', { name: /get.*\/accounts\/\{id\}/i });
  const sidebar = endpointButton.closest('.lg\\:w-64');
  expect(sidebar).toBeInTheDocument();
  expect(sidebar).toHaveClass('w-full', 'lg:w-64');
  expect(container.querySelector('.flex-col.gap-4.lg\\:flex-row')).toBeInTheDocument();

  fireEvent.click(endpointButton);
  expect(screen.getByLabelText(/id/i)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
});

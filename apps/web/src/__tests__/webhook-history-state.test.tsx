/**
 * Webhook history states (Savitura/Savitools#762):
 *  - Shows distinct loading, empty, and error states for webhook history.
 *  - Confines Retry to reloading history without sending or replaying webhooks.
 *  - Preserves an existing successful webhook test response across history
 *    failures and retries.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { WebhookTester } from '@/components/webhooks/webhook-tester';
import {
  fetchWebhookHistory,
  fetchWebhookSigningStatus,
  fetchWebhookTemplates,
  replayWebhook,
  sendWebhook,
  type WebhookHistoryEntry,
  type WebhookTemplate,
} from '@/lib/api';

jest.mock('@/components/command-palette', () => ({
  useCommandPalette: () => ({ registerContextActions: () => () => {} }),
  ShortcutBadge: () => null,
}));

jest.mock('@/lib/recent-items', () => ({ addRecentItem: jest.fn() }));

jest.mock('@/lib/api', () => ({
  apiErrorMessage: (err: unknown, fallback: string) =>
    err instanceof Error && err.message ? err.message : fallback,
  fetchWebhookTemplates: jest.fn(),
  fetchWebhookSigningStatus: jest.fn(),
  fetchWebhookHistory: jest.fn(),
  saveWebhookTemplate: jest.fn(),
  sendWebhook: jest.fn(),
  replayWebhook: jest.fn(),
}));

const templatesMock = fetchWebhookTemplates as jest.MockedFunction<typeof fetchWebhookTemplates>;
const historyMock = fetchWebhookHistory as jest.MockedFunction<typeof fetchWebhookHistory>;
const signingMock = fetchWebhookSigningStatus as jest.MockedFunction<
  typeof fetchWebhookSigningStatus
>;
const sendMock = sendWebhook as jest.MockedFunction<typeof sendWebhook>;
const replayMock = replayWebhook as jest.MockedFunction<typeof replayWebhook>;

const TEMPLATE: WebhookTemplate = {
  provider: 'crowdpay',
  eventType: 'payment.created',
  description: 'A payment was created',
  schema: {},
  samplePayload: { event: 'payment.created' },
};

function makeEntry(overrides: Partial<WebhookHistoryEntry> = {}): WebhookHistoryEntry {
  return {
    id: 'delivery-1',
    eventType: 'payment.created',
    endpointUrl: 'https://example.test/hook',
    method: 'POST',
    payload: { event: 'payment.created' },
    requestHeaders: { 'content-type': 'application/json' },
    responseStatus: 200,
    responseHeaders: { 'content-type': 'application/json' },
    responseBody: '{"received":true}',
    latencyMs: 18,
    timestamp: 1_700_000_000_000,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function historySection() {
  const heading = screen.getByRole('heading', { name: 'Webhook History & Replay' });
  return heading.parentElement as HTMLElement;
}

describe('WebhookTester history loading, empty, and error states (#762)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    templatesMock.mockResolvedValue([TEMPLATE]);
    signingMock.mockRejectedValue(new Error('not configured'));
  });

  it('shows a single loading state before history resolves and hides the empty state', async () => {
    const pendingHistory = deferred<WebhookHistoryEntry[]>();
    historyMock.mockReturnValueOnce(pendingHistory.promise);

    render(<WebhookTester />);

    const section = historySection();
    expect(within(section).getAllByText('Loading webhook history...')).toHaveLength(1);
    expect(within(section).queryByText('No history available')).not.toBeInTheDocument();
    expect(within(section).queryByText('Could not load webhook history')).not.toBeInTheDocument();

    await act(async () => {
      pendingHistory.resolve([]);
      await pendingHistory.promise;
    });

    expect(within(section).queryByText('Loading webhook history...')).not.toBeInTheDocument();
    expect(within(section).getByText('No history available')).toBeInTheDocument();
  });

  it('displays loaded records when history succeeds', async () => {
    historyMock.mockResolvedValueOnce([
      makeEntry({
        id: 'hist-1',
        eventType: 'invoice.paid',
        endpointUrl: 'https://hooks.example.test/invoices',
      }),
    ]);

    render(<WebhookTester />);

    const section = historySection();
    expect(
      await within(section).findByRole('button', { name: 'Inspect invoice.paid webhook' }),
    ).toBeInTheDocument();
    expect(within(section).queryByText('Loading webhook history...')).not.toBeInTheDocument();
    expect(within(section).queryByText('No history available')).not.toBeInTheDocument();
    expect(within(section).queryByText('Could not load webhook history')).not.toBeInTheDocument();
  });

  it('displays the empty state when history succeeds with no records', async () => {
    historyMock.mockResolvedValueOnce([]);

    render(<WebhookTester />);

    const section = historySection();
    expect(await within(section).findByText('No history available')).toBeInTheDocument();
    expect(within(section).queryByText('Loading webhook history...')).not.toBeInTheDocument();
    expect(within(section).queryByText('Could not load webhook history')).not.toBeInTheDocument();
  });

  it('shows an error state instead of the empty state when history fails, and handles retry failures and recoveries', async () => {
    const user = userEvent.setup();
    historyMock.mockRejectedValueOnce(new Error('Database timeout'));

    render(<WebhookTester />);

    const section = historySection();
    expect(await within(section).findByText('Could not load webhook history')).toBeInTheDocument();
    expect(within(section).getByText('Database timeout')).toBeInTheDocument();
    expect(within(section).queryByText('No history available')).not.toBeInTheDocument();
    expect(historyMock).toHaveBeenCalledTimes(1);

    // Retry while in flight shows the loading state, then keeps/restores error on failure.
    const retryFailure = deferred<WebhookHistoryEntry[]>();
    historyMock.mockReturnValueOnce(retryFailure.promise);

    await user.click(within(section).getByRole('button', { name: 'Retry' }));
    expect(historyMock).toHaveBeenCalledTimes(2);
    expect(within(section).getByText('Loading webhook history...')).toBeInTheDocument();
    expect(within(section).queryByText('No history available')).not.toBeInTheDocument();

    await act(async () => {
      retryFailure.reject(new Error('Still unavailable'));
      await retryFailure.promise.catch(() => {});
    });

    expect(await within(section).findByText('Could not load webhook history')).toBeInTheDocument();
    expect(within(section).getByText('Still unavailable')).toBeInTheDocument();
    expect(within(section).queryByText('No history available')).not.toBeInTheDocument();

    // Subsequent successful retry replaces the error state with the loaded history records.
    historyMock.mockResolvedValueOnce([
      makeEntry({
        id: 'hist-recovered',
        eventType: 'transfer.settled',
        endpointUrl: 'https://hooks.example.test/settled',
      }),
    ]);

    await user.click(within(section).getByRole('button', { name: 'Retry' }));
    expect(historyMock).toHaveBeenCalledTimes(3);
    expect(
      await within(section).findByRole('button', { name: 'Inspect transfer.settled webhook' }),
    ).toBeInTheDocument();
    expect(within(section).queryByText('Could not load webhook history')).not.toBeInTheDocument();
    expect(within(section).queryByText('Still unavailable')).not.toBeInTheDocument();
    expect(sendMock).not.toHaveBeenCalled();
    expect(replayMock).not.toHaveBeenCalled();
    expect(templatesMock).toHaveBeenCalledTimes(1);
  });

  it('preserves an existing successful webhook response when history fails and on history retry', async () => {
    const user = userEvent.setup();
    const sentResponse = makeEntry({
      id: 'send-ok-1',
      eventType: 'payment.created',
      endpointUrl: 'https://example.test/hook',
      responseStatus: 202,
      responseBody: '{"delivery":"preserved-response"}',
      latencyMs: 42,
    });

    historyMock.mockResolvedValueOnce([]);
    sendMock.mockResolvedValueOnce(sentResponse);

    render(<WebhookTester />);
    await within(historySection()).findByText('No history available');

    fireEvent.change(screen.getByPlaceholderText('https://your-server.com/webhook-handler'), {
      target: { value: 'https://example.test/hook' },
    });

    // History refresh called right after sendWebhook fails.
    historyMock.mockRejectedValueOnce(new Error('History store unreachable'));

    await user.click(screen.getByRole('button', { name: /Send Webhook/i }));

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(historyMock).toHaveBeenCalledTimes(2);

    // Successful webhook response stays visible and no send error is raised.
    expect(await screen.findByText('{"delivery":"preserved-response"}')).toBeInTheDocument();
    expect(screen.getByText('202')).toBeInTheDocument();
    expect(screen.queryByText(/Failed to send webhook/i)).not.toBeInTheDocument();

    // History card shows its own error and Retry button.
    const section = historySection();
    expect(within(section).getByText('Could not load webhook history')).toBeInTheDocument();
    expect(within(section).getByText('History store unreachable')).toBeInTheDocument();

    // Retrying history succeeds with a different record; original test response stays displayed.
    historyMock.mockResolvedValueOnce([
      makeEntry({
        id: 'hist-other',
        eventType: 'payout.completed',
        endpointUrl: 'https://other.example.test/hook',
        responseStatus: 200,
        responseBody: '{"delivery":"older-history-item"}',
      }),
    ]);

    await user.click(within(section).getByRole('button', { name: 'Retry' }));

    expect(
      await within(section).findByRole('button', { name: 'Inspect payout.completed webhook' }),
    ).toBeInTheDocument();
    expect(within(section).queryByText('Could not load webhook history')).not.toBeInTheDocument();

    // Response Inspector still displays the original successful send response.
    expect(screen.getByText('{"delivery":"preserved-response"}')).toBeInTheDocument();
    expect(screen.getByText('202')).toBeInTheDocument();
    expect(screen.queryByText('{"delivery":"older-history-item"}')).not.toBeInTheDocument();

    // Retrying history never triggered another send or replay.
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(replayMock).not.toHaveBeenCalled();
    expect(historyMock).toHaveBeenCalledTimes(3);
  });
});

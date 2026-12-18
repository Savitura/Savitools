/**
 * Webhook tester draft preservation (Savitura/Savitools#752): a slow template
 * response must never overwrite a draft the user typed or a payload restored
 * from history, while a fresh visit still prefills a sample.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { WebhookTester } from '@/components/webhooks/webhook-tester';
import {
  fetchWebhookHistory,
  fetchWebhookSigningStatus,
  fetchWebhookTemplates,
  type WebhookHistoryEntry,
  type WebhookTemplate,
} from '@/lib/api';

jest.mock('@/components/command-palette', () => ({
  useCommandPalette: () => ({ registerContextActions: jest.fn(() => jest.fn()) }),
  ShortcutBadge: () => null,
}));
jest.mock('@/lib/recent-items', () => ({ addRecentItem: jest.fn() }));
jest.mock('@/lib/api', () => ({
  apiErrorMessage: (_err: unknown, fallback: string) => fallback,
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

const TEMPLATE: WebhookTemplate = {
  provider: 'crowdpay',
  eventType: 'template.sample',
  description: 'Sample template',
  schema: { payload: 'object' },
  samplePayload: { from: 'template' },
};

const HISTORY_ENTRY: WebhookHistoryEntry = {
  id: 'h1',
  eventType: 'history.event',
  endpointUrl: 'https://example.test/hook',
  method: 'POST',
  payload: { from: 'history' },
  requestHeaders: { 'content-type': 'application/json' },
  responseStatus: 200,
  responseHeaders: {},
  responseBody: '{}',
  latencyMs: 12,
  timestamp: 1_700_000_000_000,
};

const SAMPLE_JSON = JSON.stringify(TEMPLATE.samplePayload, null, 2);
const HISTORY_JSON = JSON.stringify(HISTORY_ENTRY.payload, null, 2);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const editor = () => screen.getByLabelText('Webhook payload editor') as HTMLTextAreaElement;

beforeEach(() => {
  jest.clearAllMocks();
  signingMock.mockRejectedValue(new Error('not needed'));
  historyMock.mockResolvedValue([]);
});

describe('WebhookTester draft preservation (#752)', () => {
  it('prefills the first template sample on a fresh visit', async () => {
    templatesMock.mockResolvedValue([TEMPLATE]);

    render(<WebhookTester />);

    await waitFor(() => expect(editor().value).toBe(SAMPLE_JSON));
  });

  it('keeps a typed draft when a slow template response resolves', async () => {
    const slowTemplates = deferred<WebhookTemplate[]>();
    templatesMock.mockReturnValue(slowTemplates.promise);

    render(<WebhookTester />);
    const draft = '{\n  "mine": true\n}';
    fireEvent.change(editor(), { target: { value: draft } });

    await act(async () => {
      slowTemplates.resolve([TEMPLATE]);
      await slowTemplates.promise;
    });

    expect(editor().value).toBe(draft);
  });

  it('keeps a history selection when a slow template response resolves', async () => {
    const slowTemplates = deferred<WebhookTemplate[]>();
    templatesMock.mockReturnValue(slowTemplates.promise);
    historyMock.mockResolvedValue([HISTORY_ENTRY]);

    render(<WebhookTester />);

    const row = await waitFor(() => {
      const target = screen
        .getAllByText('history.event')
        .map((el) => el.closest('.cursor-pointer'))
        .find((el): el is Element => el !== null);
      expect(target).toBeDefined();
      return target!;
    });
    fireEvent.click(row);
    expect(editor().value).toBe(HISTORY_JSON);

    await act(async () => {
      slowTemplates.resolve([TEMPLATE]);
      await slowTemplates.promise;
    });

    expect(editor().value).toBe(HISTORY_JSON);
  });

  it('does not reload templates when a history entry is selected', async () => {
    templatesMock.mockResolvedValue([TEMPLATE]);
    historyMock.mockResolvedValue([HISTORY_ENTRY]);

    render(<WebhookTester />);
    await waitFor(() => expect(editor().value).toBe(SAMPLE_JSON));

    const row = screen
      .getAllByText('history.event')
      .map((el) => el.closest('.cursor-pointer'))
      .find((el): el is Element => el !== null)!;
    fireEvent.click(row);

    await act(async () => {
      await Promise.resolve();
    });

    expect(templatesMock).toHaveBeenCalledTimes(1);
    expect(historyMock).toHaveBeenCalledTimes(1);
    expect(editor().value).toBe(HISTORY_JSON);
  });
});

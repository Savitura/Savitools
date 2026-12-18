/**
 * Webhook Tester: the editor status, Send and Save as Template apply one
 * payload rule — the API's `@IsObject()` contract for `POST /webhooks/send`.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { WebhookTester } from '@/components/webhooks/webhook-tester';
import {
  fetchWebhookHistory,
  fetchWebhookSigningStatus,
  fetchWebhookTemplates,
  saveWebhookTemplate,
  sendWebhook,
} from '@/lib/api';
import type { WebhookHistoryEntry, WebhookTemplate } from '@/lib/api';

jest.mock('@/lib/api', () => ({
  apiErrorMessage: (err: unknown, fallback: string) =>
    err instanceof Error ? err.message : fallback,
  fetchWebhookTemplates: jest.fn(),
  fetchWebhookSigningStatus: jest.fn(),
  saveWebhookTemplate: jest.fn(),
  sendWebhook: jest.fn(),
  fetchWebhookHistory: jest.fn(),
  replayWebhook: jest.fn(),
}));

jest.mock('@/components/command-palette', () => ({
  useCommandPalette: () => ({
    registerContextActions: () => () => {},
  }),
  ShortcutBadge: () => null,
}));

jest.mock('@/lib/recent-items', () => ({
  addRecentItem: jest.fn(),
}));

const templatesMock = fetchWebhookTemplates as jest.MockedFunction<typeof fetchWebhookTemplates>;
const historyMock = fetchWebhookHistory as jest.MockedFunction<typeof fetchWebhookHistory>;
const signingMock = fetchWebhookSigningStatus as jest.MockedFunction<
  typeof fetchWebhookSigningStatus
>;
const sendMock = sendWebhook as jest.MockedFunction<typeof sendWebhook>;
const saveTemplateMock = saveWebhookTemplate as jest.MockedFunction<typeof saveWebhookTemplate>;

const TEMPLATES: WebhookTemplate[] = [
  {
    provider: 'crowdpay',
    eventType: 'payment.created',
    description: 'A payment was created',
    schema: {},
    samplePayload: { event: 'payment.created' },
  },
];

const DELIVERY: WebhookHistoryEntry = {
  id: 'delivery-1',
  eventType: 'payment.created',
  endpointUrl: 'https://example.test/hook',
  payload: {},
  requestHeaders: {},
  responseStatus: 200,
  responseHeaders: {},
  responseBody: 'ok',
  latencyMs: 5,
  timestamp: 1_700_000_000_000,
};

async function renderTester() {
  templatesMock.mockResolvedValue(TEMPLATES);
  historyMock.mockResolvedValue([]);
  signingMock.mockResolvedValue(null as never);
  sendMock.mockResolvedValue(DELIVERY);
  saveTemplateMock.mockResolvedValue(TEMPLATES[0]);
  render(<WebhookTester />);
  await screen.findByRole('button', { name: /payment\.created/i });
  fireEvent.change(screen.getByPlaceholderText('https://your-server.com/webhook-handler'), {
    target: { value: 'https://example.test/hook' },
  });
}

function setPayload(text: string) {
  fireEvent.change(screen.getByLabelText('Webhook payload editor'), {
    target: { value: text },
  });
}

const sendButton = () => screen.getByRole('button', { name: /Send Webhook/i });

async function saveAsTemplate() {
  await userEvent.click(screen.getByRole('button', { name: /Save as Template/i }));
  await userEvent.type(screen.getByPlaceholderText('e.g. custom.stellar.payment'), 'custom.x');
  await userEvent.click(screen.getByRole('button', { name: 'Save Template' }));
}

const REJECTED: Array<[string, string, RegExp]> = [
  ['array', '[{"id": 1}]', /Payload must be a JSON object, not an array/],
  ['string', '"payment.created"', /Payload must be a JSON object, not a string/],
  ['number', '42', /Payload must be a JSON object, not a number/],
  ['boolean', 'false', /Payload must be a JSON object, not a boolean/],
  ['null', 'null', /Payload must be a JSON object, not null/],
  ['invalid text', '{"event": ', /Invalid JSON: /],
];

describe('WebhookTester payload contract', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('editor, send and save all accept a JSON object', async () => {
    await renderTester();
    setPayload('{"event": "custom.event", "data": {"amount": "10"}}');

    expect(screen.getByText('Valid JSON object')).toBeInTheDocument();
    expect(screen.getByLabelText('Webhook payload editor')).toHaveAttribute(
      'aria-invalid',
      'false',
    );
    expect(sendButton()).toBeEnabled();

    await userEvent.click(sendButton());
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0][0].payload).toEqual({
      event: 'custom.event',
      data: { amount: '10' },
    });

    await saveAsTemplate();
    expect(saveTemplateMock).toHaveBeenCalledTimes(1);
    expect(saveTemplateMock.mock.calls[0][0].samplePayload).toEqual({
      event: 'custom.event',
      data: { amount: '10' },
    });
  });

  it.each(REJECTED)(
    'editor, send and save all reject a %s payload and explain why before sending',
    async (_label, text, reason) => {
      await renderTester();
      setPayload(text);

      // The editor explains the rejection, and the textarea points at it.
      const editor = screen.getByLabelText('Webhook payload editor');
      expect(editor).toHaveAttribute('aria-invalid', 'true');
      expect(editor).toHaveAccessibleDescription(reason);

      // Send is not offered, so nothing reaches the API.
      expect(sendButton()).toBeDisabled();
      await userEvent.click(sendButton());
      expect(sendMock).not.toHaveBeenCalled();

      // Save refuses with the same reason instead of saving `{}`.
      await saveAsTemplate();
      expect(await screen.findByRole('alert')).toHaveTextContent(reason);
      expect(saveTemplateMock).not.toHaveBeenCalled();
    },
  );

  it('a blank editor sends without a payload (the event template) but cannot be saved', async () => {
    await renderTester();
    setPayload('   ');

    expect(screen.getByText('Empty: the event template payload is sent')).toBeInTheDocument();
    expect(sendButton()).toBeEnabled();

    await userEvent.click(sendButton());
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0][0].payload).toBeUndefined();

    await saveAsTemplate();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Enter a JSON object payload to save as a template.',
    );
    expect(saveTemplateMock).not.toHaveBeenCalled();
  });
});

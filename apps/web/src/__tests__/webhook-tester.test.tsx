/**
 * Webhook tester: inspect every delivery from a repeated run, announce the
 * outcome without moving focus, and operate the sample template list by keyboard.
 */
import { render, screen, waitFor } from '@testing-library/react';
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
  {
    provider: 'crowdpay',
    eventType: 'payment.failed',
    description: 'A payment failed',
    schema: {},
    samplePayload: { event: 'payment.failed' },
  },
];

function entry(
  id: string,
  responseStatus: number | null,
  responseBody: string,
): WebhookHistoryEntry {
  return {
    id,
    eventType: 'payment.created',
    endpointUrl: 'https://example.test/hook',
    payload: { event: 'payment.created' },
    requestHeaders: {},
    responseStatus,
    responseHeaders: {},
    responseBody,
    latencyMs: 12,
    timestamp: 1_700_000_000_000,
  };
}

async function renderTester() {
  templatesMock.mockResolvedValue(TEMPLATES);
  historyMock.mockResolvedValue([]);
  signingMock.mockResolvedValue(null);
  render(<WebhookTester />);
  await screen.findByRole('button', { name: /payment\.created/i });
}

async function fillEndpoint() {
  await userEvent.type(
    screen.getByPlaceholderText('https://your-server.com/webhook-handler'),
    'https://example.test/hook',
  );
}

describe('WebhookTester', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('lets the user inspect every delivery from a repeated run', async () => {
    sendMock.mockResolvedValue([
      entry('delivery-1', 200, '{"ok":true}'),
      entry('delivery-2', 500, '{"ok":false}'),
    ]);
    await renderTester();
    await fillEndpoint();

    await userEvent.click(screen.getByRole('button', { name: /Send Webhook/i }));

    const first = await screen.findByRole('button', { name: 'Delivery 1, 200' });
    const second = screen.getByRole('button', { name: 'Delivery 2, 500' });
    expect(second).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText('{"ok":false}')).toBeInTheDocument();

    await userEvent.click(first);

    expect(first).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText('{"ok":true}')).toBeInTheDocument();
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it('announces a successful delivery and keeps focus on the send button', async () => {
    sendMock.mockResolvedValue(entry('delivery-1', 202, '{"accepted":true}'));
    await renderTester();
    await fillEndpoint();
    const send = screen.getByRole('button', { name: /Send Webhook/i });
    send.focus();

    await userEvent.click(send);

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Webhook delivered. Response HTTP 202.',
    );
    expect(document.activeElement).toBe(send);
  });

  it('announces a failed delivery without moving focus', async () => {
    sendMock.mockRejectedValue(new Error('Endpoint refused the delivery'));
    await renderTester();
    await fillEndpoint();
    const send = screen.getByRole('button', { name: /Send Webhook/i });
    send.focus();

    await userEvent.click(send);

    expect(await screen.findByRole('alert')).toHaveTextContent('Endpoint refused the delivery');
    expect(document.activeElement).toBe(send);
  });

  it('opens, moves through, selects, and dismisses templates from the keyboard', async () => {
    await renderTester();
    const trigger = screen.getByRole('button', { name: /Load Sample Template/i });

    trigger.focus();
    await userEvent.keyboard('{ArrowDown}');

    const list = screen.getByRole('listbox', { name: 'Load Sample Template' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(list).toHaveFocus();
    expect(screen.getByRole('option', { name: /payment\.created/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    await userEvent.keyboard('{ArrowDown}{Enter}');

    await waitFor(() => {
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(
      (screen.getByLabelText('Webhook payload editor') as HTMLTextAreaElement).value,
    ).toContain('payment.failed');

    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  describe('saving a template', () => {
    async function openSaveModal() {
      await userEvent.click(screen.getByRole('button', { name: /Save as Template/i }));
      const name = screen.getByPlaceholderText('e.g. custom.stellar.payment');
      const description = screen.getByPlaceholderText('Describe what this webhook represents');
      await userEvent.type(name, 'custom.refund');
      await userEvent.type(description, 'Refund issued');
      return { name, description };
    }

    it('announces a rejected save inline, keeps every field, and never opens a browser alert', async () => {
      const alertSpy = jest.spyOn(window, 'alert').mockImplementation(() => {});
      saveTemplateMock.mockRejectedValue(new Error('Template storage is unavailable'));
      await renderTester();
      const { name, description } = await openSaveModal();

      await userEvent.click(screen.getByRole('button', { name: 'Save Template' }));

      const announcement = await screen.findByRole('alert');
      expect(announcement).toHaveTextContent('Template storage is unavailable');
      expect(alertSpy).not.toHaveBeenCalled();
      expect(name).toHaveValue('custom.refund');
      expect(description).toHaveValue('Refund issued');
      expect(
        (screen.getByLabelText('Webhook payload editor') as HTMLTextAreaElement).value,
      ).toContain('payment.created');
      // Recoverable: the button is usable again for a retry.
      expect(screen.getByRole('button', { name: 'Save Template' })).toBeEnabled();
      alertSpy.mockRestore();
    });

    it('makes one call for repeated presses while the save is in flight', async () => {
      let finish!: () => void;
      saveTemplateMock.mockImplementation(
        () => new Promise<void>((resolve) => { finish = resolve; }) as never,
      );
      await renderTester();
      await openSaveModal();

      const save = screen.getByRole('button', { name: 'Save Template' });
      await userEvent.click(save);
      const saving = await screen.findByRole('button', { name: 'Saving…' });
      expect(saving).toBeDisabled();
      await userEvent.click(saving);
      await userEvent.click(saving);

      expect(saveTemplateMock).toHaveBeenCalledTimes(1);
      finish();
      await screen.findByText('Template successfully saved!');
    });
  });
});

/**
 * The one payload rule the Webhook Tester applies in the editor, on send and
 * on template save.
 *
 * It mirrors the API contract: `POST /webhooks/send` validates `payload` with
 * `@IsObject()`, so only a JSON object is accepted, and leaving it out makes the
 * API use the template for the event type. Arrays, strings, numbers, booleans
 * and `null` all parse as JSON but are rejected, and the editor says why before
 * anything is sent.
 */
export type WebhookPayloadCheck =
  /** Blank editor: send omits `payload`, so the API uses the event template. */
  | { kind: 'empty' }
  | { kind: 'object'; value: Record<string, unknown> }
  | { kind: 'invalid'; reason: 'syntax' | 'shape'; message: string };

function describeShape(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'an array';
  if (typeof value === 'string') return 'a string';
  if (typeof value === 'number') return 'a number';
  if (typeof value === 'boolean') return 'a boolean';
  return typeof value;
}

export function checkWebhookPayload(text: string): WebhookPayloadCheck {
  if (!text.trim()) return { kind: 'empty' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Invalid JSON syntax';
    return { kind: 'invalid', reason: 'syntax', message: `Invalid JSON: ${detail}` };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      kind: 'invalid',
      reason: 'shape',
      message: `Payload must be a JSON object, not ${describeShape(parsed)}`,
    };
  }

  return { kind: 'object', value: parsed as Record<string, unknown> };
}

/** Send accepts an object, or a blank editor to fall back to the event template. */
export function canSendPayload(check: WebhookPayloadCheck): boolean {
  return check.kind !== 'invalid';
}

/** Why a template cannot be saved from this payload, or null when it can. */
export function templatePayloadError(check: WebhookPayloadCheck): string | null {
  if (check.kind === 'object') return null;
  if (check.kind === 'empty') return 'Enter a JSON object payload to save as a template.';
  return check.message;
}

import { canSendPayload, checkWebhookPayload, templatePayloadError } from '@/lib/webhook-payload';

describe('checkWebhookPayload', () => {
  it('accepts a JSON object and returns the parsed value', () => {
    const check = checkWebhookPayload('{"event":"payment.created","data":{"id":1}}');
    expect(check).toEqual({
      kind: 'object',
      value: { event: 'payment.created', data: { id: 1 } },
    });
    expect(canSendPayload(check)).toBe(true);
    expect(templatePayloadError(check)).toBeNull();
  });

  it.each([
    ['[1, 2]', 'an array'],
    ['[]', 'an array'],
    ['"text"', 'a string'],
    ['42', 'a number'],
    ['true', 'a boolean'],
    ['null', 'null'],
  ])('rejects %s because the API only accepts an object', (text, shape) => {
    const check = checkWebhookPayload(text);
    expect(check).toEqual({
      kind: 'invalid',
      reason: 'shape',
      message: `Payload must be a JSON object, not ${shape}`,
    });
    expect(canSendPayload(check)).toBe(false);
    expect(templatePayloadError(check)).toBe(`Payload must be a JSON object, not ${shape}`);
  });

  it('rejects text that is not JSON with the parser detail', () => {
    const check = checkWebhookPayload('{oops');
    expect(check.kind).toBe('invalid');
    if (check.kind !== 'invalid') throw new Error('unreachable');
    expect(check.reason).toBe('syntax');
    expect(check.message).toMatch(/^Invalid JSON: /);
    expect(canSendPayload(check)).toBe(false);
    expect(templatePayloadError(check)).toBe(check.message);
  });

  it.each(['', '   ', '\n\t'])(
    'treats a blank editor (%j) as "use the event template" for send, but not for save',
    (text) => {
      const check = checkWebhookPayload(text);
      expect(check).toEqual({ kind: 'empty' });
      expect(canSendPayload(check)).toBe(true);
      expect(templatePayloadError(check)).toBe(
        'Enter a JSON object payload to save as a template.',
      );
    },
  );
});

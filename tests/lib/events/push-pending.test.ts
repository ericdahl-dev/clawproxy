import { describe, expect, test, vi } from 'vitest';

import { encrypt } from '@/app/lib/crypto/encryption';
import { pushPendingEvents } from '@/app/lib/events/push-pending';

function row(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    routeId: 'route-1',
    routeSlug: 'github',
    headers: encrypt(JSON.stringify({ 'x-event': id })),
    body: encrypt(`{"id":"${id}"}`),
    contentType: 'application/json',
    receivedAt: '2026-01-01 00:00:00+00',
    leaseExpiresAt: '2026-01-01 00:01:00+00',
    attemptCount: 2,
    ...overrides,
  };
}

async function push(rows: unknown[]) {
  const send = vi.fn();
  const db = vi.fn().mockResolvedValue(rows);
  await pushPendingEvents(db as never, { send }, 'node-1');
  return send.mock.calls.map(([raw]) => JSON.parse(raw as string));
}

describe('pushPendingEvents', () => {
  test('sends headers and body decrypted', async () => {
    const [event] = await push([row('evt-1')]);

    expect(event).toMatchObject({
      type: 'event',
      id: 'evt-1',
      headers: { 'x-event': 'evt-1' },
      body: '{"id":"evt-1"}',
      attemptCount: 2,
    });
  });

  test('an event that cannot be decrypted does not hold back the rest', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const sent = await push([row('bad', { body: 'v1:a:b:c' }), row('good')]);

    expect(sent.map((e) => e.id)).toEqual(['good']);
    expect(errorSpy).toHaveBeenCalledOnce();
    errorSpy.mockRestore();
  });
});

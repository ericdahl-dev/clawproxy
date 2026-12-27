import type { Sql } from 'postgres';
import type { WebSocket } from 'ws';

import { decrypt } from '../crypto/envelope';
import type { WsEventPayload } from '../ws/protocol';

const DEFAULT_LEASE_DURATION_SECONDS = 60;
const DEFAULT_MAX_RETRY_ATTEMPTS = 5;

/** headers and body as stored: encrypted. */
type StoredEvent = Omit<WsEventPayload, 'headers'> & { headers: string };

/** Leases a node's pending and lease-expired events and sends them, decrypted, over its socket. */
export async function pushPendingEvents(db: Sql, ws: Pick<WebSocket, 'send'>, nodeId: string): Promise<void> {
  const rows = await db<StoredEvent[]>`
    WITH candidates AS (
      SELECT e.id
      FROM events e
      WHERE e.node_id = ${nodeId}
        AND e.expires_at > now()
        AND e.attempt_count < ${DEFAULT_MAX_RETRY_ATTEMPTS}
        AND (
          e.status = 'pending'
          OR (e.status = 'leased' AND e.lease_expires_at <= now())
        )
      ORDER BY e.received_at ASC
    )
    UPDATE events e
    SET
      status = 'leased',
      lease_expires_at = now() + (${DEFAULT_LEASE_DURATION_SECONDS} * interval '1 second'),
      attempt_count = e.attempt_count + 1,
      updated_at = now()
    FROM candidates c
    WHERE e.id = c.id
    RETURNING
      e.id,
      e.route_id AS "routeId",
      (SELECT r.slug FROM routes r WHERE r.id = e.route_id) AS "routeSlug",
      e.headers_json AS headers,
      e.body_text AS body,
      e.content_type AS "contentType",
      e.received_at::text AS "receivedAt",
      e.lease_expires_at::text AS "leaseExpiresAt",
      e.attempt_count AS "attemptCount"
  `;
  for (const row of rows) {
    let event: WsEventPayload;
    try {
      event = {
        ...row,
        headers: JSON.parse(decrypt(row.headers)) as Record<string, string>,
        body: decrypt(row.body),
      };
    } catch (err) {
      console.error('[ws] Failed to decrypt event %s: %s', row.id, (err as Error).message);
      continue;
    }
    ws.send(JSON.stringify({ type: 'event', ...event }));
  }
}

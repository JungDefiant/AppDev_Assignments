import { randomUUID } from 'node:crypto';

/**
 * Assigns a unique correlation/request ID to every request.
 *
 * - Honors a safe inbound `X-Request-ID` header (so upstream proxies can
 *   propagate an existing trace id).
 * - Otherwise generates a UUID v4.
 * - Echoes the id back to the client as `X-Request-Id` so a user-reported
 *   issue can be grepped in the logs by exact id.
 * - Records a high-resolution start time used for duration measurement.
 */
export function requestContext(req, res, next) {
  const incoming = req.get('x-request-id');
  const isSafe = incoming && /^[A-Za-z0-9._-]{8,64}$/.test(incoming);

  req.correlationId = isSafe ? incoming : randomUUID();
  req.startedAt = process.hrtime.bigint();

  res.set('X-Request-Id', req.correlationId);
  next();
}

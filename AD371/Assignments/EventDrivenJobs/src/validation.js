'use strict';

/**
 * Input validation for POST /api/jobs.
 *
 * Accepted shape:
 *   {
 *     "type": "image.resize",            // required, snake/dot/dash name
 *     "data": { ... },                   // optional, job-specific payload
 *     "simulateTransientFailure": true,   // optional, demo: fail once then succeed
 *     "simulatePermanentFailure": true,  // optional, demo: exhaust retries -> DLQ
 *     "processingMs": 3000               // optional, override simulated work time
 *   }
 */

const JOB_TYPE_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const ALLOWED_KEYS = ['type', 'data', 'simulateTransientFailure', 'simulatePermanentFailure', 'processingMs'];

const isBoolean = (v) => typeof v === 'boolean';

export function validateJobInput(raw) {
  const errors = [];

  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['body must be a JSON object'] };
  }

  const unknown = Object.keys(raw).filter((k) => !ALLOWED_KEYS.includes(k));
  if (unknown.length > 0) {
    errors.push(`unknown field(s): ${unknown.join(', ')} (allowed: ${ALLOWED_KEYS.join(', ')})`);
  }

  const { type, data = {}, simulateTransientFailure = false, simulatePermanentFailure = false, processingMs = null } = raw;

  if (typeof type !== 'string' || !JOB_TYPE_RE.test(type)) {
    errors.push('"type" is required and must match [A-Za-z0-9._:-] (max 64 chars)');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    errors.push('"data" must be a JSON object');
  }
  if (!isBoolean(simulateTransientFailure)) {
    errors.push('"simulateTransientFailure" must be a boolean');
  }
  if (!isBoolean(simulatePermanentFailure)) {
    errors.push('"simulatePermanentFailure" must be a boolean');
  }
  if (processingMs !== null) {
    if (typeof processingMs !== 'number' || !Number.isInteger(processingMs) || processingMs < 500 || processingMs > 60000) {
      errors.push('"processingMs" must be an integer between 500 and 60000 (ms)');
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  return {
    ok: true,
    value: { type, data, simulateTransientFailure, simulatePermanentFailure, processingMs },
  };
}

'use strict';

/**
 * Central configuration - every value overridable via environment variables
 * (picked up by `--env-file-if-exists=.env` in the npm scripts).
 */

function int(name, fallback) {
  const n = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export const config = {
  // REST API
  host: process.env.HOST || '127.0.0.1',
  port: int('PORT', 3000),
  maxBodyBytes: 1024 * 1024, // 1 MiB JSON payload cap

  // Broker
  rabbitUrl: process.env.RABBITMQ_URL || 'amqp://guest:guest@127.0.0.1:5672/%2F',
  connectRetries: 30,
  reconnectDelayMs: 2000,

  // Job store
  dataDir: process.env.DATA_DIR || 'data',

  // Worker
  maxAttempts: int('MAX_ATTEMPTS', 3),
};

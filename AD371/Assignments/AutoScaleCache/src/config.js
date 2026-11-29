'use strict';

/**
 * Central configuration. Every value can be overridden through environment
 * variables so the exact same image runs locally, in Docker Compose and in
 * Kubernetes without rebuilds.
 */

function toInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

module.exports = {
  // HTTP port the web service listens on
  port: toInt(process.env.PORT, 3000),

  // External Redis instance (never embedded in the app container)
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',

  // Cache-Aside TTL in seconds (assignment requirement: 60)
  cacheTtlSeconds: toInt(process.env.CACHE_TTL_SECONDS, 60),

  // Simulated "expensive DB query" latency for /api/data/:id
  slowOpDelayMs: toInt(process.env.SLOW_OP_DELAY_MS, 500),

  // Upper bound accepted for /api/compute?n=... (protects against abuse)
  computeMaxN: toInt(process.env.COMPUTE_MAX_N, 50000)
};

'use strict';

/**
 * Distributed caching layer + Cache-Aside implementation.
 *
 *   1. GET the key from the external Redis instance.
 *   2. HIT  -> return the cached payload immediately.
 *   3. MISS -> run the expensive operation, SET the result with a TTL
 *              (default 60s), then return it.
 *
 * Redis is treated as a pure cache: if it is unavailable the service
 * degrades gracefully to computing every request (no hard dependency).
 */

const Redis = require('ioredis');
const config = require('./config');

const client = new Redis(config.redisUrl, {
  // Fail fast-ish instead of hanging requests when Redis is down
  maxRetriesPerRequest: 1,
  retryStrategy: (times) => Math.min(times * 200, 2000),
  enableOfflineQueue: false,
  // Good hygiene for cache clients
  enableAutoPipelining: true
});

client.on('error', (err) => {
  // Keep the process alive; cache errors must not crash the web service
  console.error(`[cache] redis error: ${err.message}`);
});
client.on('connect', () => console.log(`[cache] connected to redis at ${config.redisUrl}`));

// Lightweight in-process stats (per pod) for observability
const stats = { hits: 0, misses: 0, sets: 0, errors: 0 };

/**
 * Cache-Aside helper.
 *
 * @param {string} key            Redis key, e.g. "data:v1:42"
 * @param {object} opts
 * @param {number} opts.ttlSeconds  TTL for SET EX
 * @param {Function} opts.compute    async/ sync function producing the value on miss
 * @returns {Promise<{value: object, cache: 'HIT'|'MISS'}>}
 */
async function getOrCompute(key, { ttlSeconds, compute }) {
  // 1. Check the cache first
  try {
    const cached = await client.get(key);
    if (cached !== null) {
      stats.hits++;
      return { value: JSON.parse(cached), cache: 'HIT' };
    }
  } catch (err) {
    stats.errors++;
    console.error(`[cache] GET failed for ${key}: ${err.message}`);
  }

  // 2. Cache miss (or cache unavailable) -> run the expensive operation
  stats.misses++;
  const value = await compute();

  // 3. Store with TTL (fire-and-forget on error; cache write failures are non-fatal)
  try {
    await client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    stats.sets++;
  } catch (err) {
    stats.errors++;
    console.error(`[cache] SET failed for ${key}: ${err.message}`);
  }

  return { value, cache: 'MISS' };
}

async function ping() {
  const reply = await client.ping();
  if (reply !== 'PONG') throw new Error(`unexpected PING reply: ${reply}`);
}

function getStats() {
  const total = stats.hits + stats.misses;
  return {
    ...stats,
    totalRequests: total,
    hitRatio: total === 0 ? null : Number((stats.hits / total).toFixed(4))
  };
}

async function close() {
  await client.quit().catch(() => client.disconnect());
}

module.exports = { getOrCompute, ping, getStats, close, client };

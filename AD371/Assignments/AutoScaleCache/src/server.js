'use strict';

/**
 * Web service exposing Cache-Aside endpoints backed by external Redis.
 *
 * GET /api/data/:id      -> simulated expensive DB query (500ms delay + CPU)
 * GET /api/compute?n=N   -> CPU-heavy prime computation
 * GET /stats             -> per-pod cache hit/miss counters
 * GET /healthz,/readyz   -> Kubernetes liveness/readiness probes
 *
 * Every data endpoint returns an `X-Cache: HIT|MISS` header.
 */

const express = require('express');
const config = require('./config');
const { getOrCompute, ping: redisPing, getStats, close: redisClose } = require('./cache');
const { expensiveDataLookup, heavyCompute } = require('./slowOp');

const app = express();
app.disable('x-powered-by');

function elapsedMs(start) {
  return Number(process.hrtime.bigint() - start) / 1e6;
}

function respondFromCache(req, res, { value, cache }, startedAt) {
  res.set({
    'X-Cache': cache, // 'HIT' or 'MISS'
    'X-Response-Time-Ms': elapsedMs(startedAt).toFixed(2),
    'Cache-Control': 'no-store' // the browser must not bypass our Redis layer
  });
  res.json(value);
}

// ---------------------------------------------------------------- health ---
app.get('/healthz', (_req, res) => res.status(200).json({ status: 'ok' }));

app.get('/readyz', async (_req, res) => {
  try {
    await redisPing();
    res.status(200).json({ status: 'ready', redis: 'up' });
  } catch (err) {
    res.status(503).json({ status: 'not-ready', redis: 'down', error: err.message });
  }
});

app.get('/', (_req, res) =>
  res.json({
    service: 'autoscale-cache',
    endpoints: {
      data: '/api/data/:id (expensive simulated DB lookup, cached 60s)',
      compute: '/api/compute?n=10000 (CPU-heavy prime computation, cached 60s)',
      stats: '/stats (per-pod cache counters)',
      healthz: '/healthz',
      readyz: '/readyz'
    }
  })
);

// ------------------------------------------------------------ /api/data ---
app.get('/api/data/:id', async (req, res) => {
  const startedAt = process.hrtime.bigint();
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1 || id > 1_000_000) {
    return res.status(400).json({ error: 'id must be an integer between 1 and 1000000' });
  }

  const result = await getOrCompute(`data:v1:${id}`, {
    ttlSeconds: config.cacheTtlSeconds,
    compute: () => expensiveDataLookup(id)
  });

  respondFromCache(req, res, result, startedAt);
});

// ---------------------------------------------------------- /api/compute ---
app.get('/api/compute', async (req, res) => {
  const startedAt = process.hrtime.bigint();
  const n = Number.parseInt(req.query.n, 10);
  if (!Number.isInteger(n) || n < 1 || n > config.computeMaxN) {
    return res.status(400).json({ error: `n must be an integer between 1 and ${config.computeMaxN}` });
  }

  const result = await getOrCompute(`compute:v1:${n}`, {
    ttlSeconds: config.cacheTtlSeconds,
    compute: () => heavyCompute(n) // synchronous CPU-bound work
  });

  respondFromCache(req, res, result, startedAt);
});

// ---------------------------------------------------------------- /stats ---
app.get('/stats', (_req, res) => res.json({ pod: process.env.HOSTNAME || 'local', cache: getStats() }));

// -------------------------------------------------------------- fallback ---
app.use((_req, res) => res.status(404).json({ error: 'not found' }));
app.use((err, _req, res, _next) => {
  console.error(`[server] unhandled error: ${err.stack}`);
  res.status(500).json({ error: 'internal server error' });
});

// --------------------------------------------------------------- startup ---
const server = app.listen(config.port, () => {
  console.log(`[server] listening on :${config.port} (redis=${config.redisUrl}, ttl=${config.cacheTtlSeconds}s, slowOp=${config.slowOpDelayMs}ms)`);
});

// Graceful shutdown (Kubernetes sends SIGTERM before killing a pod)
async function shutdown(signal) {
  console.log(`[server] ${signal} received, shutting down gracefully`);
  server.close(async () => {
    await redisClose();
    process.exit(0);
  });
  // Safety net if connections do not drain in time
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

'use strict';

/**
 * Ingress REST API (producer) - zero-dependency node:http server.
 *
 * Endpoints:
 *   POST /api/jobs      - validate, persist 'queued', publish to RabbitMQ,
 *                         respond IMMEDIATELY with 202 Accepted + Job ID
 *   GET  /api/jobs      - recent jobs (dashboard history)
 *   GET  /api/jobs/:id  - current job status (queued|processing|completed|failed)
 *   GET  /api/stats     - live queue depths (driven from AMQP)
 *   GET  /healthz       - liveness probe
 *   GET  /              - HTML dashboard
 *
 * The API never blocks on the worker: after confirming the broker accepted
 * the persistent message it returns 202 and the client polls for status.
 */

import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { jobStore } from './jobStore.js';
import { connectWithRetry, openChannel, publishJob, TOPOLOGY } from './broker.js';
import { validateJobInput } from './validation.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const log = {
  info: (...a) => console.log('[api ]', ...a),
  error: (...a) => console.error('[api ]', ...a),
};

/* ------------------------------------------------------------------ */
/* Broker publisher (lazy connect + automatic reconnect)              */
/* ------------------------------------------------------------------ */

let channelPromise = null;

function getChannel() {
  if (!channelPromise) {
    channelPromise = (async () => {
      const conn = await connectWithRetry(log);
      const channel = await openChannel(conn);
      conn.on('close', () => {
        channelPromise = null;
        log.info('broker publisher disconnected - will reconnect on next request');
      });
      return channel;
    })().catch((err) => {
      channelPromise = null; // next request retries
      throw err;
    });
  }
  return channelPromise;
}

/* ------------------------------------------------------------------ */
/* HTTP helpers                                                       */
/* ------------------------------------------------------------------ */

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req, limitBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(Object.assign(new Error(`request body exceeds ${limitBytes} bytes`), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}


/* ------------------------------------------------------------------ */
/* Route handlers                                                     */
/* ------------------------------------------------------------------ */

async function handleCreateJob(req, res) {
  const raw = (await readBody(req, config.maxBodyBytes)).toString('utf-8');

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return sendJson(res, 400, { error: 'request body must be valid JSON' });
  }

  const { ok, errors, value } = validateJobInput(parsed);
  if (!ok) return sendJson(res, 400, { error: 'validation failed', details: errors });

  const id = randomUUID();
  const job = jobStore.create({ id, type: value.type, payload: value });

  // Publish BEFORE responding: with a confirm channel the promise only
  // resolves once the broker has accepted the persistent message.
  try {
    const channel = await getChannel();
    await publishJob(channel, job);
  } catch (err) {
    log.error(`failed to enqueue job ${id}: ${err.message}`);
    jobStore.markFailed(id, `could not enqueue: ${err.message}`);
    return sendJson(res, 503, { error: 'message broker unavailable, job not accepted', jobId: id });
  }

  log.info(`accepted job ${id} (type=${job.type}) -> 202`);
  // 202 Accepted: the request is valid and queued, but processing is async.
  return sendJson(res, 202, {
    id,
    status: 'queued',
    message: 'Job accepted and enqueued; poll the status endpoint until completed.',
    statusUrl: `/api/jobs/${id}`,
  });
}

async function handleGetJob(res, id) {
  const job = jobStore.get(id);
  if (!job) return sendJson(res, 404, { error: `job '${id}' not found` });
  return sendJson(res, 200, job);
}

async function handleListJobs(res) {
  return sendJson(res, 200, { count: 50, jobs: jobStore.list(50) });
}

async function handleStats(res) {
  try {
    const channel = await getChannel();
    const [main, dead] = await Promise.all([
      channel.checkQueue(TOPOLOGY.jobQueue),
      channel.checkQueue(TOPOLOGY.deadLetterQueue),
    ]);
    return sendJson(res, 200, {
      queues: {
        [TOPOLOGY.jobQueue]: { messageCount: main.messageCount, consumerCount: main.consumerCount },
        [TOPOLOGY.deadLetterQueue]: { messageCount: dead.messageCount, consumerCount: dead.consumerCount },
      },
    });
  } catch {
    return sendJson(res, 503, { error: 'message broker unavailable' });
  }
}

async function handleDashboard(res) {
  try {
    const html = await readFile(join(__dirname, 'public', 'index.html'), 'utf-8');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
  } catch (err) {
    log.error(err.message);
    sendJson(res, 500, { error: 'dashboard asset missing' });
  }
}

/* ------------------------------------------------------------------ */
/* Router                                                             */
/* ------------------------------------------------------------------ */

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
  const path = url.pathname;
  const jobId = path.match(/^\/api\/jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i)?.[1];

  try {
    if (req.method === 'GET' && path === '/') return await handleDashboard(res);
    if (req.method === 'GET' && path === '/healthz') return sendJson(res, 200, { ok: true, uptimeSeconds: Math.round(process.uptime()) });
    if (req.method === 'POST' && path === '/api/jobs') return await handleCreateJob(req, res);
    if (req.method === 'GET' && path === '/api/jobs') return await handleListJobs(res);
    if (req.method === 'GET' && jobId) return await handleGetJob(res, jobId.toLowerCase());
    if (req.method === 'GET' && path === '/api/stats') return await handleStats(res);
    return sendJson(res, 404, { error: `no route for ${req.method} ${path}` });
  } catch (err) {
    const status = err.statusCode ?? 500;
    log.error(`${req.method} ${path} -> ${status}: ${err.message}`);
    sendJson(res, status, { error: err.message });
  }
});

server.listen(config.port, config.host, () => {
  log.info(`REST API listening on http://${config.host}:${config.port}`);
  log.info(`dashboard:        http://${config.host}:${config.port}/`);
  log.info(`submit a job:    curl -X POST http://127.0.0.1:${config.port}/api/jobs -H "Content-Type: application/json" -d '{"type":"image.resize","data":{"width":128}}'`);
});

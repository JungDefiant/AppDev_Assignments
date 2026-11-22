'use strict';

/**
 * End-to-end smoke test - starts the API and a worker as child processes
 * against the Docker Compose RabbitMQ broker, then verifies the full
 * lifecycle through real AMQP deliveries:
 *
 *   1. happy path:            queued -> processing -> completed (1 attempt)
 *   2. transient failure:     attempt 1 NACKed + requeued, attempt 2 completes
 *   3. permanent failure:     3 attempts exhausted -> 'failed' + dead-letter
 *
 * Exit code 0 = all assertions passed.
 */

import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const API = 'http://127.0.0.1:3000';
const log = (...a) => console.log('[test]', ...a);
const fail = (msg) => { console.error('[test] FAIL:', msg); process.exitCode = 1; };

function node(args) {
  const child = spawn(process.execPath, ['--no-warnings', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => process.stdout.write(`  ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`  ${d}`));
  return child;
}

async function waitForApi(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${API}/healthz`);
      if (res.ok) return true;
    } catch { /* not up yet */ }
    await sleep(500);
  }
  return false;
}

async function postJob(body) {
  const res = await fetch(`${API}/api/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function pollUntil(id, predicate, timeoutMs = 40000) {
  const deadline = Date.now() + timeoutMs;
  let job;
  while (Date.now() < deadline) {
    const res = await fetch(`${API}/api/jobs/${id}`);
    job = await res.json();
    if (predicate(job)) return job;
    await sleep(1000);
  }
  throw new Error(`timeout waiting for job ${id} (last status: ${job?.status})`);
}

async function assert(cond, msg) {
  if (cond) log(`PASS: ${msg}`);
  else { fail(msg); throw new Error(msg); }
}

async function main() {
  log('starting API + worker child processes...');
  const api = node(['src/server.js']);
  const worker = node(['src/worker.js']);
  const children = [api, worker];
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { children.forEach((c) => c.kill(sig)); process.exit(1); });

  try {
    if (!(await waitForApi())) throw new Error('API did not become healthy in time');
    log('API healthy');

    // --- 1. happy path -------------------------------------------------
    let r = await postJob({ type: 'image.resize', data: { width: 128 }, processingMs: 1000 });
    await assert(r.status === 202, `POST returns 202 (got ${r.status})`);
    const happy = r.body;
    await assert(typeof happy.id === 'string', '202 body contains a Job ID');
    const done = await pollUntil(happy.id, (j) => j.status === 'completed');
    await assert(done.attempts === 1, `happy path completed in 1 attempt (got ${done.attempts})`);

    // --- 2. transient failure (NACK + requeue, then ACK) ---------------
    r = await postJob({ type: 'report.generate', simulateTransientFailure: true, processingMs: 800 });
    const transient = r.body;
    const retried = await pollUntil(transient.id, (j) => j.status === 'completed');
    await assert(retried.attempts === 2, `transient failure recovered on attempt 2 (got ${retried.attempts})`);

    // --- 3. permanent failure (retries exhausted -> DLQ) --------------
    r = await postJob({ type: 'email.send', simulatePermanentFailure: true, processingMs: 500 });
    const doomed = r.body;
    const failed = await pollUntil(doomed.id, (j) => j.status === 'failed');
    await assert(failed.attempts === 3, `permanent failure exhausted 3 attempts (got ${failed.attempts})`);
    const stats = await (await fetch(`${API}/api/stats`)).json();
    const deadCount = stats.queues['jobs.dead'].messageCount;
    await assert(deadCount >= 1, `message dead-lettered to jobs.dead (count=${deadCount})`);

    // --- validation rejection ------------------------------------------
    r = await postJob({ data: { oops: true } });
    await assert(r.status === 400, `invalid job rejected with 400 (got ${r.status})`);

    // --- unknown id -----------------------------------------------------
    const nf = await fetch(`${API}/api/jobs/00000000-0000-4000-8000-000000000000`);
    await assert(nf.status === 404, `unknown job id returns 404 (got ${nf.status})`);

    console.log('\n[test] all assertions passed ✔');
  } catch (err) {
    fail(err.message);
  } finally {
    children.forEach((c) => c.kill());
    await sleep(500);
    process.exit(process.exitCode ?? 0);
  }
}

main();

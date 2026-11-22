'use strict';

/**
 * Worker (consumer) - continuously consumes the durable 'jobs.process'
 * queue and updates the shared job-status store.
 *
 * Delivery semantics (at-least-once):
 *   - prefetch(1): take one job at a time, so several workers can be
 *     started (`npm run worker` in another terminal) for fair sharing.
 *   - success                 -> jobStore.markCompleted + channel.ack(msg)
 *   - transient failure       -> channel.nack(msg, requeue=true)  (retry)
 *   - attempts exhausted      -> channel.nack(msg, requeue=false)
 *                                  -> dead-lettered to jobs.dead
 *
 * Simulated work: 3-5 second delay (override with payload.processingMs).
 */

import os from 'node:os';
import { connectWithRetry, openChannel, TOPOLOGY } from './broker.js';
import { jobStore } from './jobStore.js';

const log = {
  info: (...a) => console.log(`[wrk ${os.hostname().slice(0, 8)}]`, ...a),
  error: (...a) => console.error(`[wrk ${os.hostname().slice(0, 8)}]`, ...a),
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

/** The simulated business logic for every job type. */
async function performWork(job, attempts) {
  const delayMs = job.payload.processingMs ?? randInt(3000, 5000);
  log.info(`processing job ${job.id} (type=${job.type}, attempt ${attempts}/${job.maxAttempts}, ~${delayMs}ms)`);
  await sleep(delayMs);

  // Demo failure injection (validated booleans on the job envelope):
  if (job.payload.simulatePermanentFailure) {
    throw new Error('simulated permanent failure (every attempt fails)');
  }
  if (job.payload.simulateTransientFailure && attempts < 2) {
    throw new Error('simulated transient failure (succeeds on retry)');
  }

  return {
    processedBy: os.hostname(),
    processingMs: delayMs,
    attempts,
    finishedAt: new Date().toISOString(),
  };
}

/** Handle one AMQP delivery, then ACK or NACK it. */
async function handleMessage(channel, msg) {
  if (msg === null) {
    // Consumer was cancelled by the broker (e.g. queue deleted).
    log.error('consumer cancelled by broker - exiting so a supervisor can restart');
    process.exit(1);
  }

  const id = msg.properties.messageId;
  let job = jobStore.get(id);

  if (!job) {
    // Unknown message (e.g. store wiped while messages persisted).
    log.error(`job ${id} not found in status store - discarding message`);
    channel.ack(msg);
    return;
  }

  job = jobStore.markProcessing(id); // queued -> processing, attempts += 1

  try {
    const result = await performWork(job, job.attempts);
    jobStore.markCompleted(id, result);
    channel.ack(msg); // success - remove from queue
    log.info(`completed job ${id} (attempt ${job.attempts}) -> ACK`);
  } catch (err) {
    if (job.attempts < job.maxAttempts) {
      // Transient failure - put the message back on the queue for a retry.
      jobStore.requeue(id, `attempt ${job.attempts}/${job.maxAttempts} failed: ${err.message} - requeued`);
      channel.nack(msg, false, true); // requeue = true
      log.error(`transient failure for job ${id}: ${err.message} -> NACK(requeue)`);
    } else {
      // Retries exhausted - reject without requeue: RabbitMQ routes the
      // message to jobs.process's dead-letter exchange -> jobs.dead queue.
      jobStore.markFailed(id, `attempts ${job.attempts}/${job.maxAttempts} exhausted: ${err.message} - dead-lettered`);
      channel.nack(msg, false, false); // requeue = false -> DLQ
      log.error(`job ${id} failed permanently: ${err.message} -> NACK(dead-letter)`);
    }
  }
}

async function main() {
  log.info(`worker starting - consuming '${TOPOLOGY.jobQueue}'`);
  const conn = await connectWithRetry(log);
  const channel = await openChannel(conn);

  await channel.prefetch(1); // one unacked message at a time per worker

  await channel.consume(TOPOLOGY.jobQueue, (msg) => {
    // amqplib callbacks must not block the connection heartbeats, so the
    // async handler is fired and forget; it always ACKs/NACKs in finally.
    handleMessage(channel, msg).catch((err) => {
      log.error(`unexpected worker crash for a message: ${err.message}`);
      // Last resort: requeue so the message is not lost.
      try { if (msg) channel.nack(msg, false, true); } catch { /* channel already closed */ }
    });
  }, { noAck: false }); // explicit acknowledgments only

  log.info('waiting for jobs... (Ctrl+C to stop)');
}

main().catch((err) => {
  log.error(`fatal: ${err.message}`);
  process.exit(1);
});

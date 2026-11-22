'use strict';

/**
 * RabbitMQ connectivity + topology, shared by the API (publisher) and
 * the worker (consumer). Both processes assert the same idempotent
 * topology, so either one can start first.
 *
 * Topology:
 *
 *   jobs.dx (direct, durable)  -- job.new -->  jobs.process (durable)
 *                                                  |
 *                                                  | x-dead-letter-exchange
 *                                                  v on NACK (requeue=false)
 *   jobs.dlx (direct, durable) -- jobs.dead -->  jobs.dead (durable parking lot)
 *
 * - `jobs.process` is a DURABLE queue holding PERSISTENT messages, so
 *   neither a broker restart nor a worker crash loses accepted jobs.
 * - Messages are always explicitly ACKed/NACKed (no auto-ack "fire and
 *   forget"), giving at-least-once delivery.
 * - Anything rejected without requeue lands in `jobs.dead` for inspection
 *   instead of vanishing.
 */

import amqp from 'amqplib';
import { config } from './config.js';

export const TOPOLOGY = Object.freeze({
  jobExchange: 'jobs.dx',
  deadLetterExchange: 'jobs.dlx',
  jobQueue: 'jobs.process',
  deadLetterQueue: 'jobs.dead',
  routingKey: 'job.new',
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Connect to RabbitMQ, retrying until the broker is reachable (the API
 * and worker may boot before `docker compose up` finishes).
 */
export async function connectWithRetry(log = console) {
  let lastError;
  for (let attempt = 1; attempt <= config.connectRetries; attempt++) {
    try {
      const conn = await amqp.connect(config.rabbitUrl);
      log.info(`[broker] connected to ${config.rabbitUrl.replace(/\/\/.*@/, '//***@')}`);
      // A dropped connection invalidates every channel on it; the simplest
      // correct policy is to surface it and let the process supervisor
      // (or `npm run dev:worker`) restart us.
      conn.on('error', (err) => log.error(`[broker] connection error: ${err.message}`));
      conn.on('close', () => log.error('[broker] connection closed - exiting so a supervisor can restart'));
      return conn;
    } catch (err) {
      lastError = err;
      log.info(`[broker] not reachable yet (attempt ${attempt}/${config.connectRetries}): ${err.message}`);
      await sleep(config.reconnectDelayMs);
    }
  }
  throw new Error(`could not reach RabbitMQ after ${config.connectRetries} attempts: ${lastError.message}`);
}

/** Assert the whole exchange/queue/binding topology (idempotent). */
export async function assertTopology(channel) {
  await channel.assertExchange(TOPOLOGY.jobExchange, 'direct', { durable: true });
  await channel.assertExchange(TOPOLOGY.deadLetterExchange, 'direct', { durable: true });

  await channel.assertQueue(TOPOLOGY.jobQueue, {
    durable: true,
    arguments: {
      'x-dead-letter-exchange': TOPOLOGY.deadLetterExchange,
      'x-dead-letter-routing-key': TOPOLOGY.deadLetterQueue,
    },
  });
  await channel.assertQueue(TOPOLOGY.deadLetterQueue, { durable: true });

  await channel.bindQueue(TOPOLOGY.jobQueue, TOPOLOGY.jobExchange, TOPOLOGY.routingKey);
  await channel.bindQueue(TOPOLOGY.deadLetterQueue, TOPOLOGY.deadLetterExchange, TOPOLOGY.deadLetterQueue);
}

/** Open a channel with the topology asserted. */
export async function openChannel(conn) {
  const channel = await conn.createConfirmChannel();
  await assertTopology(channel);
  return channel;
}

/**
 * Publish a job envelope as a persistent message.
 * (createConfirmChannel + publish = the broker confirms receipt before
 * we hand the 202 back to the client.)
 */
export function publishJob(channel, job) {
  return new Promise((resolve, reject) => {
    channel.publish(
      TOPOLOGY.jobExchange,
      TOPOLOGY.routingKey,
      Buffer.from(JSON.stringify(job)),
      {
        persistent: true,                       // survive broker restarts
        contentType: 'application/json',
        messageId: job.id,                      // Job ID == AMQP message id
        timestamp: Math.floor(Date.now() / 1000),
      },
      (err) => (err ? reject(err) : resolve()),
    );
  });
}

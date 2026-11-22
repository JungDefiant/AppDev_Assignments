'use strict';

/**
 * Job status store - the shared state between the REST API and the worker.
 *
 * The two services are decoupled processes, so the job lifecycle
 * (queued -> processing -> completed | failed) is persisted in SQLite
 * via the built-in `node:sqlite` module (zero extra dependencies).
 *
 * WAL journaling lets the API (reads/writes) and the worker (writes)
 * share the same file safely from two separate processes.
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

mkdirSync(config.dataDir, { recursive: true });

const db = new DatabaseSync(join(config.dataDir, 'jobs.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous  = NORMAL;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS jobs (
    id           TEXT PRIMARY KEY,
    type         TEXT NOT NULL,
    payload      TEXT NOT NULL,                    -- full JSON job envelope
    status       TEXT NOT NULL DEFAULT 'queued',   -- queued | processing | completed | failed
    attempts     INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL,
    result       TEXT,
    error        TEXT,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs (created_at DESC);
`);

const stmt = {
  insert: db.prepare(`
    INSERT INTO jobs (id, type, payload, status, attempts, max_attempts, created_at, updated_at)
    VALUES (?, ?, ?, 'queued', 0, ?, ?, ?)`),
  get: db.prepare('SELECT * FROM jobs WHERE id = ?'),
  list: db.prepare('SELECT * FROM jobs ORDER BY created_at DESC, id DESC LIMIT ?'),
  markProcessing: db.prepare(
    "UPDATE jobs SET status = 'processing', attempts = attempts + 1, error = NULL, updated_at = ? WHERE id = ?"),
  markCompleted: db.prepare(
    "UPDATE jobs SET status = 'completed', result = ?, error = NULL, updated_at = ? WHERE id = ?"),
  requeue: db.prepare(
    "UPDATE jobs SET status = 'queued', error = ?, updated_at = ? WHERE id = ?"),
  markFailed: db.prepare(
    "UPDATE jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?"),
};

/** Map a DB row to the public API shape (camelCase, parsed JSON columns). */
function toJob(row) {
  if (!row) return null;
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    payload: JSON.parse(row.payload),
    result: row.result === null ? null : JSON.parse(row.result),
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const jobStore = {
  /** Persist a newly accepted job in the 'queued' state. */
  create({ id, type, payload, maxAttempts = config.maxAttempts }) {
    const now = new Date().toISOString();
    stmt.insert.run(id, type, JSON.stringify(payload), maxAttempts, now, now);
    return this.get(id);
  },

  get(id) {
    return toJob(stmt.get.get(id));
  },

  /** Most recent jobs, newest first (used by the dashboard). */
  list(limit = 50) {
    return stmt.list.all(limit).map(toJob);
  },

  /**
   * Transition a job to 'processing' and bump its attempt counter.
   * @returns the updated job (so the worker knows the attempt number)
   */
  markProcessing(id) {
    stmt.markProcessing.run(new Date().toISOString(), id);
    return this.get(id);
  },

  markCompleted(id, result) {
    stmt.markCompleted.run(JSON.stringify(result ?? null), new Date().toISOString(), id);
  },

  /** Transient failure - message will be requeued for another attempt. */
  requeue(id, error) {
    stmt.requeue.run(error, new Date().toISOString(), id);
  },

  /** Terminal failure - attempts exhausted, message is dead-lettered. */
  markFailed(id, error) {
    stmt.markFailed.run(error, new Date().toISOString(), id);
  },
};

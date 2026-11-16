/**
 * Relational store connection (SQLite via Node's built-in node:sqlite —
 * zero npm dependencies).
 *
 * The DDL in docs/schema.sql is the single source of truth: it is read and
 * executed on every open, and CREATE TABLE/INDEX IF NOT EXISTS makes that
 * idempotent.
 */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const DDL_PATH = resolve(here, '../docs/schema.sql');

export function openSqlDatabase(dbPath = process.env.SQLITE_PATH ?? './data/inventory.db') {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  // SQLite requires this pragma per-connection for FK enforcement.
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(readFileSync(DDL_PATH, 'utf8'));
  return db;
}

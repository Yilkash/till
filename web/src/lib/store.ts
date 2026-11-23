import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

let database: DatabaseSync | undefined;
/** One durable database on a local persistent volume, shared by processes on this host. */
export function db(): DatabaseSync {
  if (database) return database;
  const file = resolve(/* turbopackIgnore: true */ process.env.TILL_DB_FILE ?? ".data/till.sqlite");
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const d = new DatabaseSync(file);
  d.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS challenges (nonce TEXT PRIMARY KEY, body TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS links (scope TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, owner TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runs (key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, body TEXT NOT NULL, lease INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks (id INTEGER PRIMARY KEY, chain INTEGER NOT NULL, vault TEXT NOT NULL, body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS tasks_vault ON tasks(chain, vault, id);
    CREATE TABLE IF NOT EXISTS limits (bucket TEXT NOT NULL, id TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(bucket,id));
    CREATE INDEX IF NOT EXISTS limits_expiry ON limits(expires);
    CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY);
  `);
  database = d;
  return d;
}

export function atomic<T>(fn: () => T): T {
  const d = db();
  d.exec("BEGIN IMMEDIATE");
  try { const result = fn(); d.exec("COMMIT"); return result; }
  catch (e) { d.exec("ROLLBACK"); throw e; }
}

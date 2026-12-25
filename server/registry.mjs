import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
export const registryPath =
  process.env.GRANTBRAIN_REGISTRY ||
  fileURLToPath(new URL('../catalog/registry.sqlite', import.meta.url))
export function openRegistry(filename = registryPath) {
  mkdirSync(dirname(filename), { recursive: true })
  const db = new DatabaseSync(filename)
  db.exec(`PRAGMA busy_timeout=10000;
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS feeds(
      id TEXT PRIMARY KEY,name TEXT NOT NULL,url TEXT NOT NULL,secondary INTEGER NOT NULL,
      checked TEXT,successful TEXT,next_due TEXT,result TEXT,message TEXT,as_of TEXT,
      total INTEGER DEFAULT 0,run_id INTEGER
    ) STRICT;
    CREATE TABLE IF NOT EXISTS runs(
      id INTEGER PRIMARY KEY,source TEXT NOT NULL REFERENCES feeds(id),
      started TEXT NOT NULL,finished TEXT,result TEXT NOT NULL,added INTEGER DEFAULT 0,
      changed INTEGER DEFAULT 0,seen INTEGER DEFAULT 0,removed INTEGER DEFAULT 0,
      message TEXT,requests TEXT,issues TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS runs_feed ON runs(source,id);
    CREATE TABLE IF NOT EXISTS coverage(
      name TEXT PRIMARY KEY,source TEXT NOT NULL REFERENCES feeds(id),
      url TEXT NOT NULL,count INTEGER,error TEXT,checked TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS measures(
      id TEXT PRIMARY KEY,source TEXT NOT NULL REFERENCES feeds(id),url TEXT NOT NULL,
      data TEXT NOT NULL,hash TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL,
      seen TEXT NOT NULL,as_of TEXT,run_id INTEGER REFERENCES runs(id),
      misses INTEGER NOT NULL DEFAULT 0,archived INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS measures_feed ON measures(source,archived);
    CREATE TABLE IF NOT EXISTS versions(
      id INTEGER PRIMARY KEY,measure TEXT NOT NULL REFERENCES measures(id),
      run_id INTEGER NOT NULL REFERENCES runs(id),event TEXT NOT NULL,at TEXT NOT NULL,
      hash TEXT NOT NULL,data TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS versions_id ON versions(measure,id);
    CREATE TABLE IF NOT EXISTS lease(name TEXT PRIMARY KEY,owner TEXT,expires INTEGER) STRICT;
    PRAGMA user_version=1;`)
  return db
}
const day = 86400000
export const today = (now) => new Date(now + 3 * 3600000).toISOString().slice(0, 10)
export function stateOf(row, p, now = Date.now()) {
  if (row.archived) return 'archived'
  const d = today(now)
  if (
    p.status === 'closed' ||
    (p.deadlineAt && Date.parse(p.deadlineAt) <= now) ||
    (p.deadline && !p.deadlineAt && p.deadline < d)
  )
    return 'closed'
  if (
    row.misses ||
    now - Date.parse(row.seen) > 3 * day ||
    (row.as_of && now - Date.parse(row.as_of) > 7 * day)
  )
    return 'stale'
  if (row.secondary) return 'unknown'
  if (p.start && p.start > d) return 'upcoming'
  if (p.status === 'upcoming' && !p.start && now - Date.parse(row.seen) < day) return 'upcoming'
  if (p.status === 'upcoming') return 'unknown'
  if (p.status === 'open' && p.deadline && p.deadline >= d) return 'open'
  return 'unknown'
}
export function snapshot(db) {
  const now = Date.now()
  const rows = db
    .prepare(`SELECT m.*,f.secondary FROM registry.measures m JOIN registry.feeds f ON f.id=m.source`)
    .all()
  const items = rows.map((r) => {
    const p = JSON.parse(r.data)
    return {
      ...p,
      id: r.id,
      source: r.source,
      checked: r.seen,
      asOf: r.as_of,
      updated: r.updated,
      status: stateOf(r, p, now),
    }
  })
  const feeds = db
    .prepare(
      `SELECT id,name,url,secondary,checked,successful,next_due AS nextDue,result,message,as_of AS asOf,total FROM registry.feeds ORDER BY secondary,name`,
    )
    .all()
  const regions = db.prepare('SELECT * FROM registry.coverage ORDER BY name').all()
  const runs = db
    .prepare(
      'SELECT id,source,started,finished,result,added,changed,seen,removed,message FROM registry.runs ORDER BY id DESC LIMIT 35',
    )
    .all()
  return { items, feeds, regions, runs, at: new Date(now).toISOString() }
}

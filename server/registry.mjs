import { installReference, enrich } from './reference.mjs'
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
    CREATE INDEX IF NOT EXISTS measures_details_target ON measures(json_extract(data,'$.detailsFor'))
      WHERE json_extract(data,'$.detailsFor') IS NOT NULL;
    CREATE TABLE IF NOT EXISTS detail_checks(
      source TEXT NOT NULL REFERENCES feeds(id), url TEXT NOT NULL,
      checked TEXT NOT NULL, error TEXT, PRIMARY KEY(source,url)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS regional_operators(
      id TEXT PRIMARY KEY,name TEXT NOT NULL,alias TEXT NOT NULL,region TEXT NOT NULL,
      url TEXT NOT NULL,kind TEXT NOT NULL,listed TEXT NOT NULL,
      source_url TEXT,
      checked TEXT,result TEXT,message TEXT,pages INTEGER NOT NULL DEFAULT 0,
      matched INTEGER NOT NULL DEFAULT 0,active INTEGER NOT NULL DEFAULT 1
    ) STRICT;
    CREATE INDEX IF NOT EXISTS regional_operators_queue ON regional_operators(active,region,checked);
    CREATE TABLE IF NOT EXISTS versions(
      id INTEGER PRIMARY KEY,measure TEXT NOT NULL REFERENCES measures(id),
      run_id INTEGER NOT NULL REFERENCES runs(id),event TEXT NOT NULL,at TEXT NOT NULL,
      hash TEXT NOT NULL,data TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS versions_id ON versions(measure,id);
    CREATE TABLE IF NOT EXISTS lease(name TEXT PRIMARY KEY,owner TEXT,expires INTEGER) STRICT;
    PRAGMA user_version=1;`)
  if (
    !db
      .prepare('PRAGMA table_info(regional_operators)')
      .all()
      .some((column) => column.name === 'source_url')
  ) {
    db.exec('ALTER TABLE regional_operators ADD COLUMN source_url TEXT')
  }
  installReference(db)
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
function rowData(row, now) {
  const data = JSON.parse(row.data)
  return {
    ...data,
    id: row.id,
    source: row.source,
    checked: row.seen,
    asOf: row.as_of,
    updated: row.updated,
    status: stateOf(row, data, now),
  }
}

function addOfficialDetails(item, candidates, now) {
  const available = candidates.filter(
    (row) => !row.secondary && !row.archived && !row.misses && Date.parse(row.seen) >= now - 3 * day,
  )
  if (!available.length) {
    if (item.details)
      item.details = { ...item.details, url: item.url, source: item.source, checked: item.checked }
    return item
  }
  // Recent official material from the registry outranks secondary summaries.
  // Prefer an organiser's detailed explanation when the registry has only links.
  const sources = available.map((row) => rowData(row, now))
  const official =
    sources.find((p) => p.authoritative && !['gisp-official', 'regional-web'].includes(p.source)) ??
    sources.find((p) => p.authoritative && p.source === 'regional-web') ??
    sources.find((p) => p.authoritative)
  const best = sources.find((p) => p.details?.overview && !p.authoritative) ?? official ?? sources[0]
  item.details = {
    ...official?.details,
    ...best.details,
    url: best.url,
    source: best.source,
    checked: best.checked,
  }
  if (official && official !== best) {
    item.details.links = [
      ...new Map(
        [...best.details.links, ...official.details.links].map((link) => [link.url, link]),
      ).values(),
    ]
    if (!item.details.stages.length) item.details.stages = official.details.stages
    for (const key of ['eligibility', 'terms', 'uses', 'operator', 'documents']) {
      item.details[key] ||= official.details[key]
    }
  }
  if (official) {
    if (official.details.stages.some((stage) => stage.amount)) item.max = null
    for (const key of ['max', 'start', 'deadline', 'deadlineAt', 'period']) {
      if (official[key] != null) item[key] = official[key]
    }
    if (
      ['open', 'upcoming', 'closed'].includes(official.status) &&
      !['archived', 'stale'].includes(item.status)
    ) {
      item.status = official.status
    }
    item.official = { source: official.source, url: official.url, checked: official.checked }
  }
  return item
}

export function catalogProgram(db, row, now = Date.now()) {
  const item = rowData(row, now)
  if (item.detailsFor) return null
  const supplements = db
    .prepare(
      `SELECT m.*,f.secondary FROM registry.measures m
    JOIN registry.feeds f ON f.id=m.source WHERE json_extract(m.data,'$.detailsFor')=?
    ORDER BY m.seen DESC`,
    )
    .all(item.url)
  const reference = db.prepare('SELECT url,data FROM registry.support_facts WHERE target=?').get(item.id)
  return enrich(addOfficialDetails(item, supplements, now), reference, now, stateOf)
}

export function catalogItems(rows, now = Date.now(), references = []) {
  const byTarget = new Map(references.map(row => [row.target, row]))
  const details = new Map()
  const items = []
  for (const row of rows) {
    const p = JSON.parse(row.data)
    if (p.detailsFor) {
      const group = details.get(p.detailsFor) ?? []
      group.push(row)
      details.set(p.detailsFor, group)
    } else {
      items.push(rowData(row, now))
    }
  }
  for (const item of items) {
    addOfficialDetails(
      item,
      (details.get(item.url) || []).sort((a, b) => b.seen.localeCompare(a.seen)),
      now,
    )
    enrich(item, byTarget.get(item.id), now, stateOf)
  }
  return items
}

export function snapshot(db) {
  const now = Date.now()
  const rows = db
    .prepare(`SELECT m.*,f.secondary FROM registry.measures m JOIN registry.feeds f ON f.id=m.source`)
    .all()
  const items = catalogItems(rows, now, db.prepare('SELECT target,url,data FROM registry.support_facts').all())
  const feeds = db
    .prepare(
      `SELECT id,name,url,secondary,checked,successful,next_due AS nextDue,result,message,as_of AS asOf,total FROM registry.feeds ORDER BY secondary,name`,
    )
    .all()
  // Catalog clients resolve authoritative attributions through the source list.
  // These are read-only references, kept out of the scheduled job queue and run metrics.
  const references = new Map()
  for (const { official } of items) {
    if (!official?.source.startsWith('reference:')) continue
    const id = official.source
    const { hostname, origin } = new URL(official.url)
    const source = references.get(id) ?? {
      id, name: hostname + ' · публикации', url: origin + '/', secondary: 0,
      checked: official.checked, total: 0, result: 'reference',
    }
    source.total++
    if (official.checked > source.checked) source.checked = official.checked
    references.set(id, source)
  }
  feeds.push(...references.values())
  const regions = db
    .prepare(
      `SELECT c.*,
      (SELECT count(DISTINCT o.url) FROM registry.regional_operators o WHERE o.region=c.name AND o.active) AS operators,
      (SELECT count(DISTINCT o.url) FROM registry.regional_operators o WHERE o.region=c.name AND o.active AND o.checked IS NOT NULL) AS operatorsChecked,
      (SELECT count(DISTINCT o.url) FROM registry.regional_operators o WHERE o.region=c.name AND o.active AND o.result IN ('ok','partial')) AS operatorsReachable
    FROM registry.coverage c ORDER BY c.name`,
    )
    .all()
  const runs = db
    .prepare(
      'SELECT id,source,started,finished,result,added,changed,seen,removed,message FROM registry.runs ORDER BY id DESC LIMIT 35',
    )
    .all()
  return { items, feeds, regions, runs, at: new Date(now).toISOString() }
}

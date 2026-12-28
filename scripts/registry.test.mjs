import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openRegistry, stateOf } from '../server/registry.mjs'
import { sources } from '../agent/compiled.mjs'
import { sha } from '../agent/transport.mjs'

test('Реестр — документальные основания и точность статусов', () => {
  const db = openRegistry()
  try {
    db.exec('BEGIN')
    const pages = new Map(
      db
        .prepare('SELECT id,requests FROM runs')
        .all()
        .map((r) => [r.id, JSON.parse(r.requests || '[]')]),
    )
    const rows = db
      .prepare('SELECT m.*,f.secondary FROM measures m JOIN feeds f ON f.id=m.source')
      .all()
    assert(rows.length)
    const observed = new Set()
    for (const row of rows) {
      const p = JSON.parse(row.data)
      observed.add(row.source)
      assert.equal(sha(row.data), row.hash)
      const link = row.secondary ? p.sourceUrl : p.url
      assert(
        pages
          .get(row.run_id)
          .some((q) => q.status === 200 && q.url === link && q.sha256?.length === 64),
        link,
      )
      const status = stateOf(row, p)
      if (row.secondary) assert.notEqual(status, 'open')
      if (status === 'open') {
        assert(p.deadline && p.evidence)
        const end = new Date(p.deadlineAt || p.deadline + 'T23:59:59+03:00').getTime()
        assert.equal(stateOf(row, p, end + 1001), 'closed')
      }
      if (p.status !== 'closed' && !p.deadline)
        assert.equal(
          stateOf(row, p, Date.parse(row.seen) + 4 * 86400000),
          row.archived ? 'archived' : 'stale',
        )
    }
    for (const feed of sources) {
      if (feed.directory) {
        assert(db.prepare('SELECT count(*) AS n FROM regional_operators WHERE active=1').get().n > 0)
      } else if (feed.regionalScan) {
        assert(
          db.prepare('SELECT count(*) AS n FROM regional_operators WHERE checked IS NOT NULL').get().n >
            0,
        )
      } else if (!observed.has(feed.id)) {
        const check = db.prepare('SELECT result,message FROM feeds WHERE id=?').get(feed.id)
        assert(check?.result === 'error' && check.message, feed.id)
      } else {
        assert(observed.has(feed.id), feed.id)
      }
    }
    const coverage = db.prepare('SELECT * FROM coverage').all()
    assert(coverage.length >= 89)
    assert.equal(coverage.filter((r) => r.error).length, 0)
    for (const r of coverage) {
      assert.equal(
        rows.filter((x) => x.secondary && !x.archived && JSON.parse(x.data).regions.includes(r.name))
          .length,
        r.count,
        r.name,
      )
    }
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
    db.exec('COMMIT')
  } finally {
    db.close()
  }
})

test('Справочные данные привязаны к идентификатору и реальной странице меры', async () => {
  const { catalogItems } = await import('../server/registry.mjs')
  const db = openRegistry()
  try {
    const refs = db.prepare('SELECT * FROM support_facts').all()
    const rows = db.prepare('SELECT m.*,f.secondary FROM measures m JOIN feeds f ON f.id=m.source').all()
    const now = Date.now()
    const baseline = new Map(catalogItems(rows, now).map(p => [p.id,p]))
    const enriched = catalogItems(rows, now, refs)
    assert.equal(enriched.length, baseline.size)
    assert(refs.length)
    const reference = new Map(refs.map(row => [row.target, row]))
    for (const row of refs) {
      const ref = JSON.parse(row.data)
      const proof = JSON.parse(row.proof)
      assert(proof.some(p => p.url === ref.url), row.target)
      assert(proof.every(p => /^https?:$/.test(new URL(p.url).protocol)), row.target)
      assert(!ref.pastEvent || ref.pastEvent.start <= ref.pastEvent.end)
      if (ref.status === 'open') {
        assert(ref.deadline)
        assert.equal(stateOf({seen: row.checked}, ref, Date.parse(ref.deadline) + 86400000), 'closed')
      }
    }
    for (const p of enriched) {
      const original = baseline.get(p.id)
      assert.equal(p.url, original.url)
      if (original.status === 'archived') assert.equal(p.status, 'archived')
      if (!p.details?.reference) continue
      assert.equal(reference.get(p.id).url, original.url)
      if (p.status === 'open') assert(p.deadline)
      if (p.details.stages.some(stage => stage.amount)) assert.equal(p.max, null)
      assert.equal(new Set(p.details.links.map(link => link.url)).size,p.details.links.length)
      assert(!p.details.links.some(link => link.url === p.details.url))
      if (p.details.pastEvent && !original.deadline) assert.notEqual(p.status, 'open')
    }
  } finally {
    db.close()
  }
})

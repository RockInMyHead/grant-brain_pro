import { Worker } from 'node:worker_threads'
import { transaction } from './database.mjs'
import { snapshot } from './registry.mjs'
import { publicCatalog } from './admin.mjs'
import { createSearchTraffic } from './search-traffic.mjs'

export function createAdminSearch(db, { origin, template }) {
  const traffic = createSearchTraffic(db)
  const key = origin ?? ''
  const latest = db.prepare('SELECT * FROM search_reports WHERE origin=?')
  const save = db.prepare(`
    INSERT INTO search_reports(origin, checked_at, report, history) VALUES (?,?,?,?)
    ON CONFLICT(origin) DO UPDATE SET
      checked_at=excluded.checked_at, report=excluded.report, history=excluded.history
  `)
  let active = null
  let progress = null
  let error = null

  function status() {
    return { progress, error }
  }
  function read() {
    const row = latest.get(key)
    return {
      ...status(), origin, traffic: traffic.report(),
      report: row ? { ...JSON.parse(row.report), at: row.checked_at } : null,
      history: row ? JSON.parse(row.history) : [],
    }
  }

  function store(report) {
    const at = new Date().toISOString()
    const summary = {
      at, total: report.pages.length,
      indexable: report.pages.filter(page => page.indexable).length,
      affected: report.pages.filter(page => page.issues.length > 0).length,
      sources: report.pages.filter(page => page.facts?.includes('source')).length,
    }
    const row = latest.get(key)
    const history = row ? JSON.parse(row.history) : []
    save.run(key, at, JSON.stringify(report), JSON.stringify([summary, ...history].slice(0, 30)))
  }

  function start(auto) {
    if (active) return status()
    if (auto) {
      const row = db.prepare('SELECT checked_at FROM search_reports WHERE origin=?').get(key)
      if (row && Date.now() - Date.parse(row.checked_at) < 86_400_000) return status()
    }
    const data = transaction(db, () => publicCatalog(snapshot(db)), { readOnly: true })
    const worker = new Worker(new URL('./search-worker.mjs', import.meta.url), {
      workerData: { origin, template, snapshot: data },
      env: { NODE_ENV: 'production' },
    })
    error = null
    progress = { startedAt: data.at, done: 0, total: 0 }
    active = worker
    const timeout = setTimeout(() => {
      fail()
      void worker.terminate()
    }, 300_000)
    timeout.unref()

    function finish() {
      clearTimeout(timeout)
      active = null
      progress = null
    }
    function fail(reason) {
      if (active !== worker) return
      console.error('Search audit failed', reason?.code ?? reason?.name ?? 'worker stopped')
      error = 'Не удалось завершить проверку. Повторите попытку.'
      finish()
    }
    worker.on('message', message => {
      if (active !== worker) return
      if (message.report) {
        try {
          store(message.report)
          finish()
        } catch (e) {
          fail(e)
        }
      } else {
        progress = { ...progress, done: message.done, total: message.total }
      }
    })
    worker.once('error', fail)
    worker.once('exit', () => {
      clearTimeout(timeout)
      if (active === worker) fail()
    })
    return status()
  }

  function close() {
    const worker = active
    active = null
    if (worker) void worker.terminate()
  }

  return { read, start, status, close, record: traffic.record, recordInnLookup: traffic.recordInnLookup }
}

import { randomUUID } from 'node:crypto'
import { sha, transport } from './transport.mjs'
import { today } from '../server/registry.mjs'
import { sources } from './compiled.mjs'
const iso = () => new Date().toISOString()
const tidy = (s, n) =>
  typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) || null : null
function urlOf(value) {
  const u = new URL(value)
  if (u.protocol !== 'https:' || u.username || u.password || u.port)
    throw Error('Неподдерживаемый адрес карточки')
  u.hash = ''
  for (const key of [...u.searchParams.keys()])
    if (/^(?:utm_|yclid|gclid)/i.test(key)) u.searchParams.delete(key)
  return u.href
}
function dateOf(s) {
  if (s == null) return null
  if (!/^\d{4}-\d\d-\d\d$/.test(s) || new Date(s).toISOString().slice(0, 10) !== s)
    throw Error('Некорректная дата')
  return s
}
export function normalize(value, source) {
  const title = tidy(value.title, 900)
  const evidence = tidy(value.evidence, 480)
  if (
    !title ||
    title.length < 3 ||
    !evidence ||
    !['Грант', 'Субсидия', 'Поддержка', 'Займ', 'Акселератор'].includes(value.type)
  )
    throw Error('Нет типа, названия или подтверждающего текста')
  const url = urlOf(value.url)
  const max = value.max ?? null
  if (max !== null && (!Number.isSafeInteger(max) || max < 1)) throw Error('Некорректная сумма')
  const deadline = dateOf(value.deadline),
    start = dateOf(value.start)
  const deadlineAt = value.deadlineAt ?? null
  if (start && deadline && start > deadline) throw Error('Противоречие дат')
  if (
    deadlineAt &&
    (!deadline ||
      !deadlineAt.startsWith(deadline + 'T') ||
      !/(?:Z|[+-]\d{2}:\d{2})$/.test(deadlineAt) ||
      !Number.isFinite(Date.parse(deadlineAt)))
  )
    throw Error('Неизвестное время окончания')
  const status = source.secondary ? 'unknown' : value.status
  if (!['open', 'upcoming', 'unknown', 'closed'].includes(status)) throw Error('Неизвестный статус')
  const region = tidy(value.region, 120)
  const detailsFor = value.detailsFor ? urlOf(value.detailsFor) : null
  if (detailsFor && (source.secondary || (detailsFor === url && !value.key) || !value.details)) {
    throw Error('Дополнительные сведения должны вести к другой карточке из первоисточника')
  }
  const regions = [
    ...new Set([region, ...(value.regions || [])].map((x) => tidy(x, 120)).filter(Boolean)),
  ].sort()
  const data = {
    title,
    url,
    sourceUrl: value.sourceUrl ? urlOf(value.sourceUrl) : source.url,
    type: value.type,
    region,
    regions,
    status,
    max,
    deadline,
    start,
    deadlineAt,
    description: tidy(value.description, 1600),
    evidence,
    period: tidy(value.period, 440),
    ...(value.indexSummary && { indexSummary: tidy(value.indexSummary, 850) }),
    ...(detailsFor && { detailsFor }),
    ...(detailsFor && value.authoritative && { authoritative: true }),
    ...(value.details && {
      details: {
        asOf: dateOf(value.details.asOf),
        overview: tidy(value.details.overview || value.description, 1000),
        operator: tidy(value.details.operator, 160),
        eligibility: tidy(value.details.eligibility, 1000),
        terms: tidy(value.details.terms, 1200),
        uses: tidy(value.details.uses, 1000),
        documents: tidy(value.details.documents, 1600),
        stages: (value.details.stages || [])
          .slice(0, 12)
          .map((stage) => ({
            name: tidy(stage.name, 120),
            amount: Number.isSafeInteger(stage.amount) && stage.amount > 0 ? stage.amount : null,
            description: tidy(stage.description, 480),
          }))
          .filter((stage) => stage.name),
        links: (value.details.links || [])
          .slice(0, 10)
          .map((link) => ({
            label: tidy(link.label, 120),
            url: urlOf(link.url),
          }))
          .filter((link) => link.label),
      },
    }),
  }
  const id = 'gb-' + sha(url + '\n' + (value.key ?? '')).slice(0, 28)
  const body = JSON.stringify(data)
  return { id, data, body, hash: sha(body) }
}
function save(db, source, run, result, requests) {
  const checked = iso()
  const asOf = dateOf(result.asOf)
  if (asOf && asOf > today(Date.now())) throw Error('Дата выгрузки в будущем')
  const issues = [...(result.issues || [])]
  const regions = result.regions || []
  if (
    source.secondary &&
    (!asOf || regions.length < 89 || new Set(regions.map((r) => r.name)).size !== regions.length)
  )
    throw Error('Индекс без даты или регионов')
  const records = new Map()
  for (const value of result.items) {
    try {
      const item = normalize(value, source)
      const page = source.secondary ? item.data.sourceUrl : item.data.url
      if (!requests.some((q) => q.status === 200 && q.sha256 && urlOf(q.url) === page))
        throw Error('Нет подтверждённой загрузки страницы')
      if (records.has(item.id) && records.get(item.id).hash !== item.hash)
        throw Error('Неоднозначный дубль')
      records.set(item.id, item)
    } catch (e) {
      issues.push((value.url || '') + ' ' + e.message)
    }
  }
  if (!records.size && !(source.incremental && result.attempted?.length))
    throw Error('Нет валидных записей. ' + issues.slice(0, 2).join(' '))
  const previous = db.prepare('SELECT * FROM measures WHERE source=?').all(source.id)
  const current = previous.filter((r) => !r.archived)
  if (!source.incremental && current.length >= 8 && records.size < current.length * 0.55)
    throw Error('Резкое сокращение выдачи. Требуется проверка источника')
  const latest = db.prepare('SELECT as_of FROM feeds WHERE id=?').get(source.id).as_of
  if (latest && (!asOf || asOf < latest)) throw Error('Получена более старая версия индекса')
  const partial = !!result.partial || !!issues.length || regions.some((r) => r.error)
  const write =
    db.prepare(`INSERT INTO measures(id,source,url,data,hash,created,updated,seen,as_of,run_id)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    source=excluded.source,data=excluded.data,hash=excluded.hash,updated=excluded.updated,
    seen=excluded.seen,as_of=excluded.as_of,run_id=excluded.run_id,misses=0,archived=0`)
  const get = db.prepare(
    'SELECT m.*,f.secondary FROM measures m JOIN feeds f ON f.id=m.source WHERE m.id=?',
  )
  const log = db.prepare('INSERT INTO versions(measure,run_id,event,at,hash,data) VALUES(?,?,?,?,?,?)')
  let added = 0,
    changed = 0,
    removed = 0
  for (const { id, data, hash, body } of records.values()) {
    const old = get.get(id)
    if (old && old.source !== source.id && !old.secondary) continue
    const event = !old ? 'added' : old.archived ? 'restored' : old.hash !== hash ? 'changed' : null
    write.run(
      id,
      source.id,
      data.url,
      body,
      hash,
      old?.created ?? checked,
      event ? checked : old.updated,
      checked,
      asOf,
      run,
    )
    if (event) {
      log.run(id, run, event, checked, hash, body)
      if (event === 'added') added++
      else changed++
    }
  }
  // Only two consecutive successful full crawls can archive a missing item.
  if (!partial && !source.incremental)
    for (const old of current) {
      if (records.has(old.id)) continue
      db.prepare('UPDATE measures SET misses=misses+1,archived=? WHERE id=?').run(
        old.misses >= 1 ? 1 : 0,
        old.id,
      )
      if (old.misses >= 1) {
        removed++
        log.run(old.id, run, 'archived', checked, old.hash, old.data)
      }
    }
  if (regions.length) {
    const region =
      db.prepare(`INSERT INTO coverage(name,source,url,count,error,checked) VALUES(?,?,?,?,?,?)
      ON CONFLICT(name) DO UPDATE SET source=excluded.source,url=excluded.url,count=excluded.count,error=excluded.error,checked=excluded.checked`)
    for (const r of regions) {
      region.run(r.name, source.id, urlOf(r.url), r.error ? null : r.count, r.error || null, checked)
    }
  }
  if (source.incremental) {
    const updateCheck = db.prepare(`INSERT INTO detail_checks(source,url,checked,error) VALUES(?,?,?,?)
      ON CONFLICT(source,url) DO UPDATE SET checked=excluded.checked,error=excluded.error`)
    const accepted = new Set([...records.values()].map((item) => item.data.detailsFor))
    for (const { url, error } of result.attempted ?? []) {
      updateCheck.run(
        source.id,
        urlOf(url),
        checked,
        accepted.has(url) ? error || null : error || 'Сведения не приняты',
      )
    }
  }
  const outcome = partial ? 'partial' : 'ok'
  const message = partial
    ? 'Ошибок при обработке: ' + (issues.length + regions.filter((r) => r.error).length)
    : null
  db.prepare(
    'UPDATE runs SET result=?,finished=?,seen=?,added=?,changed=?,removed=?,requests=?,issues=?,message=? WHERE id=?',
  ).run(
    outcome,
    checked,
    records.size,
    added,
    changed,
    removed,
    JSON.stringify(requests),
    JSON.stringify(issues.slice(0, 250)),
    message,
    run,
  )
  db.prepare(
    'UPDATE feeds SET result=?,checked=?,successful=?,as_of=?,message=?,next_due=?,total=? WHERE id=?',
  ).run(
    outcome,
    checked,
    checked,
    asOf,
    message,
    new Date(
      Date.now() +
        (source.incremental
          ? 300000
          : 3600000 * (source.secondary ? (partial ? 6 : 24) : partial ? 2 : 6)),
    ).toISOString(),
    source.incremental
      ? db.prepare('SELECT count(*) AS n FROM measures WHERE source=? AND archived=0').get(source.id).n
      : records.size,
    source.id,
  )
  return { source: source.id, outcome, seen: records.size, added, changed, removed, message }
}

export async function collect(db, options = {}) {
  const owner = randomUUID(),
    ttl = 40 * 60 * 1000
  if (
    !db
      .prepare(
        `INSERT INTO lease VALUES('agent',?,?) ON CONFLICT(name) DO UPDATE SET owner=excluded.owner,
    expires=excluded.expires WHERE expires<?`,
      )
      .run(owner, Date.now() + ttl, Date.now()).changes
  ) {
    console.log('Другой проход уже выполняется')
    return []
  }
  const renew = setInterval(
    () => db.prepare('UPDATE lease SET expires=? WHERE owner=?').run(Date.now() + ttl, owner),
    60000,
  )
  const results = []
  try {
    db.prepare("UPDATE runs SET result='interrupted',finished=? WHERE result='running'").run(iso())
    db.prepare("UPDATE feeds SET result='interrupted',next_due=NULL WHERE result='running'").run()
    if (options.only?.some((id) => !sources.some((s) => s.id === id)))
      throw Error('Неизвестный идентификатор источника')
    const selected = sources.filter((s) => !options.only?.length || options.only.includes(s.id))
    if (!selected.length) throw Error('Нет подходящих источников')
    for (const source of selected.sort((a, b) => Number(!!a.secondary) - Number(!!b.secondary))) {
      db.prepare(
        `INSERT INTO feeds (id,name,url,secondary) VALUES(?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,url=excluded.url,secondary=excluded.secondary`,
      ).run(source.id, source.name, source.url, source.secondary ? 1 : 0)
      const feed = db.prepare('SELECT * FROM feeds WHERE id=?').get(source.id)
      if (options.due && feed.next_due && feed.next_due > iso()) continue
      const targets =
        source.incremental || source.targetOperator
          ? db
              .prepare(
                `SELECT m.data FROM measures m
            JOIN feeds f ON f.id=m.source
            LEFT JOIN detail_checks c ON c.source=? AND c.url=m.url
            WHERE f.secondary=1 AND m.archived=0
              AND (c.checked IS NULL OR c.checked<?)
            ORDER BY c.checked, m.id`,
              )
              .all(source.id, new Date(Date.now() - 36 * 3600000).toISOString())
              .map((row) => JSON.parse(row.data))
              .filter((p) => !source.targetOperator || source.targetOperator.test(p.description || ''))
          : []
      if (source.incremental && !targets.length) continue
      const run = db
        .prepare("INSERT INTO runs(source,started,result) VALUES(?,?,'running')")
        .run(source.id, iso()).lastInsertRowid
      db.prepare("UPDATE feeds SET run_id=?,result='running' WHERE id=?").run(run, source.id)
      const requests = []
      let summary
      try {
        const get = transport(source, requests)
        const known = db
          .prepare('SELECT url FROM measures WHERE source=? AND archived=0')
          .all(source.id)
          .map((r) => r.url)
        const data = await source.collect({ known, get, targets }).finally(() => get.close())
        db.exec('BEGIN IMMEDIATE')
        try {
          summary = save(db, source, run, data, requests)
          db.exec('COMMIT')
        } catch (e) {
          db.exec('ROLLBACK')
          throw e
        }
      } catch (e) {
        const message = tidy(e.message, 350)
        db.prepare("UPDATE runs SET result='error',finished=?,message=?,requests=? WHERE id=?").run(
          iso(),
          message,
          JSON.stringify(requests),
          run,
        )
        db.prepare("UPDATE feeds SET result='error',checked=?,next_due=?,message=? WHERE id=?").run(
          iso(),
          new Date(Date.now() + 3600000 * (source.secondary ? 6 : 1)).toISOString(),
          message,
          source.id,
        )
        summary = { source: source.id, outcome: 'error', message }
      }
      console.log(JSON.stringify(summary))
      results.push(summary)
    }
    return results
  } finally {
    clearInterval(renew)
    db.prepare('DELETE FROM lease WHERE owner=?').run(owner)
  }
}

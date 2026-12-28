import { randomUUID } from 'node:crypto'
import { sha, transport } from './transport.mjs'
import { today } from '../server/registry.mjs'
import { sources } from './compiled.mjs'
import { regionalSeeds } from './regional-seeds.mjs'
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
function writeRegionalDirectory(db, result, requested, checked) {
  const csv = urlOf(result.sourceUrl)
  if (!requested.some((q) => q.status === 200 && q.sha256 && urlOf(q.url) === csv)) {
    throw Error('Нет подтверждённой загрузки реестра операторов')
  }
  const regions = new Set(
    db
      .prepare('SELECT name FROM coverage')
      .all()
      .map((row) => row.name),
  )
  const write =
    db.prepare(`INSERT INTO regional_operators (id,name,alias,region,url,kind,listed,source_url)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
    name=excluded.name,alias=excluded.alias,region=excluded.region,kind=excluded.kind,listed=excluded.listed,active=1,
    source_url=excluded.source_url,
    checked=CASE WHEN url=excluded.url THEN checked END,result=CASE WHEN url=excluded.url THEN result END,
    message=CASE WHEN url=excluded.url THEN message END,pages=CASE WHEN url=excluded.url THEN pages ELSE 0 END,
    matched=CASE WHEN url=excluded.url THEN matched ELSE 0 END,url=excluded.url`)
  for (const p of result.operators) {
    if (!regions.has(p.region) || !p.id || !p.name) throw Error('Неполные сведения об операторе')
    write.run(
      String(p.id),
      p.name,
      p.shortName || '',
      p.region,
      urlOf(p.url),
      p.kind || '',
      checked,
      csv,
    )
  }
  if (!result.issues?.length)
    db.prepare("UPDATE regional_operators SET active=0 WHERE listed<>? AND id NOT LIKE 'portal-%'").run(
      checked,
    )
}

function selectOperators(db, scheduled) {
  const age = new Date(Date.now() - 48 * 3600000).toISOString()
  const operators = db
    .prepare(
      `WITH eligible AS (
      SELECT *,row_number() OVER (PARTITION BY region,url ORDER BY
        CASE WHEN kind LIKE '%Микрофинансов%' THEN 0 WHEN kind LIKE '%Центр по развитию%' THEN 1 ELSE 2 END,id
      ) AS same_site
      FROM regional_operators WHERE active=1
    ), ordered AS (
      SELECT *,row_number() OVER (PARTITION BY region ORDER BY
        CASE WHEN checked IS NULL THEN 0 ELSE 1 END, checked,
        CASE WHEN kind LIKE '%Микрофинансов%' THEN 0 WHEN kind LIKE '%Центр по развитию%' THEN 1 ELSE 2 END,id
      ) AS round
      FROM eligible WHERE same_site=1 AND (checked IS NULL OR checked<?)
    ) SELECT * FROM ordered ORDER BY round,checked,region LIMIT ?`,
    )
    .all(age, scheduled ? 24 : 120)
  const aliases = db.prepare(
    'SELECT name,alias FROM regional_operators WHERE active=1 AND url=? AND region=?',
  )
  return operators.map((site) => ({
    ...site,
    aliases: aliases.all(site.url, site.region).flatMap((row) => [row.name, row.alias]),
  }))
}

function registerRegionalPortals(db) {
  const write =
    db.prepare(`INSERT INTO regional_operators (id,name,alias,region,url,kind,listed,source_url)
    SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM coverage WHERE name=?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,alias=excluded.alias,region=excluded.region,
    kind=excluded.kind,active=1,source_url=excluded.source_url,
    checked=CASE WHEN url=excluded.url THEN checked END,result=CASE WHEN url=excluded.url THEN result END,
    message=CASE WHEN url=excluded.url THEN message END,pages=CASE WHEN url=excluded.url THEN pages ELSE 0 END,
    matched=CASE WHEN url=excluded.url THEN matched ELSE 0 END,url=excluded.url`)
  const checked = iso()
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const p of regionalSeeds) {
      write.run(
        p.id,
        p.name,
        p.shortName || '',
        p.region,
        urlOf(p.url),
        p.kind,
        checked,
        urlOf(p.evidenceUrl),
        p.region,
      )
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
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
        ...(value.details.frequency && { frequency: tidy(value.details.frequency, 140) }),
        ...(value.details.procedure && { procedure: tidy(value.details.procedure, 1000) }),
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
  for (const value of result.items ?? []) {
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
  if (
    !records.size &&
    !(source.incremental && result.attempted?.length) &&
    !(source.directory && result.operators?.length) &&
    !(source.regionalScan && result.sites?.length)
  )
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
  if (source.directory) writeRegionalDirectory(db, result, requests, checked)
  if (source.regionalScan) {
    const writeSite =
      db.prepare(`UPDATE regional_operators SET checked=?,result=?,message=?,pages=?,matched=?
      WHERE url=? AND region=?`)
    for (const site of result.sites) {
      const matched = [...records.values()].filter((item) =>
        site.matches.includes(item.data.detailsFor),
      ).length
      writeSite.run(
        checked,
        site.result,
        tidy(site.message, 350),
        site.pages,
        matched,
        urlOf(site.url),
        site.region,
      )
    }
  }
  const seen = source.directory ? result.operators.length : records.size
  const outcome = partial ? 'partial' : 'ok'
  const message = partial
    ? 'Ошибок при обработке: ' + (issues.length + regions.filter((r) => r.error).length)
    : null
  db.prepare(
    'UPDATE runs SET result=?,finished=?,seen=?,added=?,changed=?,removed=?,requests=?,issues=?,message=? WHERE id=?',
  ).run(
    outcome,
    checked,
    seen,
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
          : 3600000 * (source.directory || source.secondary ? (partial ? 6 : 24) : partial ? 2 : 6)),
    ).toISOString(),
    source.incremental
      ? db.prepare('SELECT count(*) AS n FROM measures WHERE source=? AND archived=0').get(source.id).n
      : seen,
    source.id,
  )
  return { source: source.id, outcome, seen, added, changed, removed, message }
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
    const order = (source) =>
      source.directory ? 2 : source.regionalScan ? 3 : source.secondary ? 1 : 0
    for (const source of selected.sort((a, b) => order(a) - order(b))) {
      db.prepare(
        `INSERT INTO feeds (id,name,url,secondary) VALUES(?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,url=excluded.url,secondary=excluded.secondary`,
      ).run(source.id, source.name, source.url, source.secondary ? 1 : 0)
      const feed = db.prepare('SELECT * FROM feeds WHERE id=?').get(source.id)
      if (options.due && feed.next_due && feed.next_due > iso()) continue
      const targets =
        source.incremental || source.targetOperator || source.regionalScan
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
      if (source.regionalScan) registerRegionalPortals(db)
      const operators = source.regionalScan ? selectOperators(db, options.due) : []
      if ((source.incremental && !targets.length) || (source.regionalScan && !operators.length))
        continue
      const regions = source.directory
        ? db
            .prepare('SELECT name FROM coverage')
            .all()
            .map((row) => row.name)
        : []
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
        const getSite = (operator) =>
          transport({ ...source, url: operator.url, directoryOperator: true }, requests)
        const data = await source
          .collect({ known, get, targets, regions, operators, getSite })
          .finally(() => get.close())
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

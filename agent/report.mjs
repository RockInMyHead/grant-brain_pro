import { openRegistry, stateOf } from '../server/registry.mjs'
import { writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
const statuses = {
  open: 'Идёт приём',
  upcoming: 'Набор объявлен',
  unknown: 'Уточните приём',
  closed: 'Приём завершён',
  stale: 'Данные устарели',
  archived: 'В архиве',
}
function csv(path, rows) {
  const fmt = (v) => {
    let s = String(v ?? '')
      .replace(/[\r\n]+/g, ' ')
      .trim()
    if (/^[=+@-]/.test(s)) s = "'" + s
    return '"' + s.replaceAll('"', '""') + '"'
  }
  const tmp = path + '.tmp'
  writeFileSync(tmp, '\ufeff' + rows.map((row) => row.map(fmt).join(';')).join('\r\n') + '\r\n')
  renameSync(tmp, path)
}
export function report(db, out) {
  const now = Date.now()
  const feeds = db.prepare('SELECT * FROM feeds ORDER BY id').all()
  const regions = db.prepare('SELECT * FROM coverage ORDER BY name').all()
  const rows = db
    .prepare(
      'SELECT m.*,f.name,f.secondary,f.url AS feed_url FROM measures m JOIN feeds f ON f.id=m.source ORDER BY m.id',
    )
    .all()
  const count = {},
    byType = {},
    problems = [],
    index = new Map()
  const all = [
    [
      'ID',
      'Название',
      'Вид поддержки',
      'Регион',
      'Статус',
      'Начало приёма',
      'Дедлайн',
      'Точное время',
      'Период по источнику',
      'Лимит, руб.',
      'Поставщик',
      'Вторичный источник',
      'Страница сбора',
      'Первоисточник',
      'Дата выгрузки',
      'Обнаружено UTC',
      'Последняя проверка UTC',
      'Фрагмент',
      'ID прохода',
      'SHA-256 записи',
    ],
  ]
  for (const r of rows) {
    const p = JSON.parse(r.data),
      status = stateOf(r, p, now)
    count[status] = (count[status] || 0) + 1
    byType[p.type] = (byType[p.type] || 0) + 1
    if (
      !p.evidence ||
      !p.url ||
      !r.seen ||
      !r.hash ||
      createHash('sha256').update(r.data).digest('hex') !== r.hash
    )
      problems.push(r.id)
    const key = p.title.toLowerCase().replace(/[^а-яёa-z0-9]/giu, '') + '|' + p.regions.join('|')
    const prev = index.get(key) || []
    index.set(key, [...prev, r.id])
    all.push([
      r.id,
      p.title,
      p.type,
      p.regions.join(', '),
      statuses[status],
      p.start,
      p.deadline,
      p.deadlineAt,
      p.period,
      p.max,
      r.name,
      r.secondary ? 'Да' : 'Нет',
      r.secondary ? p.sourceUrl : p.url,
      p.url,
      r.as_of,
      r.created,
      r.seen,
      p.evidence,
      r.run_id,
      r.hash,
    ])
  }
  const summary = {
    timestamp: new Date(now).toISOString(),
    total: rows.length,
    status: count,
    byType,
    regions: regions.length,
    successfulRegions: regions.filter((r) => !r.error).length,
    distinctRegions: new Set(regions.map((r) => r.name)).size,
    knownLimits: rows.filter((r) => JSON.parse(r.data).max !== null).length,
    secondary: rows.filter((r) => r.secondary).length,
    feeds: feeds.map((f) => ({
      id: f.id,
      name: f.name,
      url: f.url,
      result: f.result,
      total: f.total,
      checked: f.checked,
      next: f.next_due,
      message: f.message,
      asOf: f.as_of,
    })),
    integrityProblems: problems,
    sameTitleRegion: [...index.values()].filter((group) => group.length > 1),
  }
  if (out) {
    mkdirSync(out, { recursive: true })
    csv(join(out, 'programs.csv'), all)
    csv(join(out, 'regions.csv'), [
      ['Регион', 'Местных мер', 'Проверено UTC', 'Источник', 'Сбой'],
      ...regions.map((r) => [r.name, r.count, r.checked, r.url, r.error]),
    ])
    const path = join(out, 'audit.json')
    writeFileSync(path + '.tmp', JSON.stringify(summary, null, 2) + '\n')
    renameSync(path + '.tmp', path)
  }
  return summary
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = openRegistry()
  try {
    const data = report(db, process.argv[2] ?? 'catalog/export')
    console.log({
      ...data,
      sameTitleRegion: data.sameTitleRegion.length,
      feeds: data.feeds.map((f) => f.id + ' ' + f.result),
    })
    if (
      data.integrityProblems.length ||
      data.successfulRegions < 89 ||
      data.feeds.some((f) => f.result !== 'ok')
    )
      process.exitCode = 2
  } finally {
    db.close()
  }
}

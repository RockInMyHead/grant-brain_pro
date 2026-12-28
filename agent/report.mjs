import { openRegistry, catalogItems } from '../server/registry.mjs'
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
  const operators = db
    .prepare('SELECT * FROM regional_operators WHERE active=1 ORDER BY region,name')
    .all()
  const rows = db
    .prepare(
      'SELECT m.*,f.name,f.secondary,f.url AS feed_url FROM measures m JOIN feeds f ON f.id=m.source ORDER BY m.id',
    )
    .all()
  const count = {},
    byType = {},
    problems = [],
    index = new Map()
  const published = new Map(catalogItems(rows, now, db.prepare('SELECT target,url,data FROM support_facts').all()).map((item) => [item.id, item]))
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
      'Условия участия',
      'Условия финансирования',
      'На что выдаётся поддержка',
      'Лимиты по этапам',
      'Перечень документов',
      'Документы и формы',
      'Сведения организатора',
      'Сверка суммы и сроков',
      'Сведения из индекса',
      'Назначение', 'Периодичность', 'Последнее найденное событие', 'Как подать', 'НПА', 'Источник дополнения', 'Дата сверки дополнения',
    ],
  ]
  for (const r of rows) {
    const p = published.get(r.id)
    const original = JSON.parse(r.data)
    if (
      !original.evidence ||
      !original.url ||
      !r.seen ||
      !r.hash ||
      createHash('sha256').update(r.data).digest('hex') !== r.hash
    )
      problems.push(r.id)
    if (!p) continue
    const status = p.status
    count[status] = (count[status] || 0) + 1
    byType[p.type] = (byType[p.type] || 0) + 1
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
      p.details?.eligibility,
      p.details?.terms,
      p.details?.uses,
      p.details?.stages
        .filter((stage) => stage.amount)
        .map((stage) => stage.name + ' — ' + stage.amount + ' ₽')
        .join(' | '),
      p.details?.documents,
      p.details?.links.map((link) => link.label + ' — ' + link.url).join(' | '),
      p.details?.url,
      p.official?.url,
      p.indexSummary,
      p.details?.overview, p.details?.frequency,
      p.details?.pastEvent && p.details.pastEvent.start + ' — ' + p.details.pastEvent.end,
      p.details?.procedure, p.details?.regulation, p.details?.reference?.url, p.details?.reference?.checked,
    ])
  }
  const active = [...published.values()].filter(p => p.status !== 'archived')
  function coverage(programs) {
    const matching = fn => programs.filter(fn).length
    return {
      total: programs.length,
      withContent: matching(p => ['overview','eligibility','terms','uses','documents','procedure']
        .some(key => p.details?.[key]?.trim())),
      limits: matching(p => p.max || p.details?.stages.some(stage => stage.amount)),
      eligibility: matching(p => p.details?.eligibility),
      documentsText: matching(p => p.details?.documents),
      documentsOrSection: matching(p => p.details?.documents ||
        p.details?.links.some(l => /документ|положени|шаблон|памятк|заявочн|образец/iu.test(l.label))),
      withDeadline: matching(p => p.deadline),
      windowTextOnly: matching(p => !p.deadline && p.period),
      frequencyOnly: matching(p => !p.deadline && !p.period && p.details?.frequency),
      pastEventOnly: matching(p => !p.deadline && !p.period && !p.details?.frequency && p.details?.pastEvent),
      noTiming: matching(p => !p.deadline && !p.period && !p.details?.frequency && !p.details?.pastEvent),
    }
  }
  const summary = {
    nonArchived: coverage(active),
    nonArchivedGrants: coverage(active.filter(p => p.type === 'Грант')),
    timestamp: new Date(now).toISOString(),
    total: published.size,
    status: count,
    byType,
    regions: regions.length,
    successfulRegions: regions.filter((r) => !r.error).length,
    distinctRegions: new Set(regions.map((r) => r.name)).size,
    knownLimits: [...published.values()].filter(
      (item) => item.max !== null || item.details?.stages.some((stage) => stage.amount),
    ).length,
    officialDetails: [...published.values()].filter((item) => item.details).length,
    operatorSites: new Set(operators.map((item) => item.url)).size,
    regionsWithOperators: new Set(operators.map((item) => item.region)).size,
    regionsWithCheckedSites: new Set(
      operators.filter((item) => item.checked).map((item) => item.region),
    ).size,
    regionsWithReachableSites: new Set(
      operators
        .filter((item) => item.result === 'ok' || item.result === 'partial')
        .map((item) => item.region),
    ).size,
    secondary: rows.filter((r) => r.secondary && published.has(r.id)).length,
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
    csv(join(out, 'regional-operators.csv'), [
      [
        'Регион',
        'Оператор',
        'Сайт',
        'Тип',
        'Источник адреса',
        'Проверено UTC',
        'Результат',
        'Страниц получено',
        'Мер сопоставлено',
        'Ошибка',
      ],
      ...operators.map((o) => [
        o.region,
        o.name,
        o.url,
        o.kind,
        o.source_url,
        o.checked,
        o.result,
        o.pages,
        o.matched,
        o.message,
      ]),
    ])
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

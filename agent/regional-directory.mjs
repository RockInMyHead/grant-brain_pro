import { isIP } from 'node:net'
import { load } from 'cheerio/slim'

const url = 'https://corpmsp.ru/support/organisations/reestroip/passport/'
const datasetHost = 'monitoring.corpmsp.ru'
const datasetPath =
  /^\/opendata\/7750005919-reestroi\/data-(\d{4})(\d{2})(\d{2})T\d{4}-structure-20230311T0002\.csv$/
const normalize = (value) => value.toLowerCase().replaceAll('ё', 'е').trim()
const words = (value) =>
  (normalize(value).match(/[а-я]+/gu) || []).filter(
    (part) =>
      !/^(?:а|г|город|область|обл|край|республика|респ|автономная|автономный|авт|округ|окр|ао|рф)$/.test(
        part,
      ),
  )
const regionKey = (value) => [...new Set(words(value))].sort().join(' ')

function parseCsv(content) {
  const rows = []
  let record = []
  let cell = ''
  let quoted = false
  let closedQuote = false
  for (let i = content.charCodeAt(0) === 0xfeff ? 1 : 0; i < content.length; i += 1) {
    const character = content[i]
    if (quoted) {
      if (character !== '"') cell += character
      else if (content[i + 1] === '"') {
        cell += '"'
        i += 1
      } else {
        quoted = false
        closedQuote = true
      }
    } else if (character === ';' || character === '\n' || character === '\r') {
      record.push(cell.trim())
      cell = ''
      closedQuote = false
      if (character === ';') continue
      if (character === '\r' && content[i + 1] === '\n') i += 1
      if (record.some(Boolean)) rows.push(record)
      record = []
    } else if (character === '"' && !cell && !closedQuote) {
      quoted = true
    } else if (closedQuote || character === '"') {
      throw Error('Некорректный формат CSV реестра Корпорации МСП')
    } else {
      cell += character
    }
  }
  if (quoted) throw Error('Незакрытая кавычка в CSV реестра Корпорации МСП')
  if (record.length || cell) rows.push([...record, cell.trim()])
  return rows
}

function currentDataset(html) {
  const $ = load(html)
  const rows = $('tr').filter((_, element) => {
    const text = $(element).children('td').eq(1).text().replace(/\s+/g, ' ')
    return /ссылка на файл набора открытых данных\s*\(текущая\)/iu.test(text)
  })
  const links = new Set(
    rows
      .find('a[href]')
      .map((_, anchor) => $(anchor).attr('href'))
      .get(),
  )
  for (const link of links) {
    const source = new URL(link, url)
    const match = datasetPath.exec(source.pathname)
    if (source.protocol !== 'https:' || source.hostname !== datasetHost || source.port || !match)
      continue
    const asOf = match.slice(1).join('-')
    if (!Number.isFinite(Date.parse(asOf)) || new Date(asOf).toISOString().slice(0, 10) !== asOf) {
      throw Error('Паспорт содержит некорректную дату набора')
    }
    return { sourceUrl: source.href, asOf }
  }
  throw Error('В паспорте не найдена текущая CSV-выгрузка ожидаемой структуры')
}

function regionResolver(regions) {
  const byKey = new Map(regions.map((region) => [regionKey(region), region]))
  function addAlias(alias, name) {
    if (regions.includes(name)) byKey.set(regionKey(alias), name)
  }
  addAlias('Кемеровская область', 'Кемеровская область — Кузбасс')
  addAlias('Кузбасс', 'Кемеровская область — Кузбасс')
  addAlias('Северная Осетия', 'Республика Северная Осетия — Алания')
  addAlias('Республика Саха', 'Республика Саха (Якутия)')
  addAlias('Якутия', 'Республика Саха (Якутия)')
  addAlias('Югра', 'Ханты-Мансийский автономный округ — Югра')
  addAlias('Ханты-Мансийский автономный округ', 'Ханты-Мансийский автономный округ — Югра')
  addAlias('Г. Санкт-Петербург', 'Санкт-Петербург')
  addAlias('ЛНР', 'Луганская Народная Республика')
  addAlias('ДНР', 'Донецкая Народная Республика')
  return (address) => {
    const parts = address
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
    const position = parts.findIndex(
      (part) => !/^(?:\d{5,7}[ .-]*|россия|российская федерация|рф)$/iu.test(part),
    )
    if (position < 0) return null
    const label = parts[position].replace(/^\d{6}\s*/, '')
    return byKey.get(regionKey(label)) || null
  }
}

function httpsWebsite(value) {
  if (!/^https:\/\//iu.test(value) || /\s/u.test(value)) return null
  try {
    const website = new URL(value)
    const domain = website.hostname
    if (
      website.protocol !== 'https:' ||
      website.username ||
      website.password ||
      website.port ||
      isIP(domain) ||
      !domain.includes('.') ||
      domain.endsWith('.') ||
      /(?:^|\.)(?:localhost|local|internal|test|invalid|example|vk\.com|ok\.ru|t\.me|dzen\.ru|rutube\.ru|2gis\.ru|maps\.yandex\.ru)$/i.test(
        domain,
      )
    )
      return null
    website.hash = ''
    for (const key of [...website.searchParams.keys()]) {
      if (/^(?:utm_|gclid|yclid)/u.test(key)) website.searchParams.delete(key)
    }
    return website.href
  } catch {
    return null
  }
}

export function parseRegionalDirectory(content, regions) {
  const resolveRegion = regionResolver(regions)
  const rows = parseCsv(content)
  if (rows.length < 800 || rows.some((row) => row.length !== 15)) {
    throw Error('Структура или объём реестра инфраструктуры изменились')
  }

  const active = rows.filter((row) => normalize(row[14]) === 'false' && /^\d{7,12}$/.test(row[0]))
  const resolved = active.map((row) => ({
    row,
    region: resolveRegion(row[8]) || resolveRegion(row[12]) || resolveRegion(row[9]),
  }))

  // The infrastructure register contains legacy address formats. Resolve older rows
  // from the register number prefix only if multiple independent organizations agree.
  const byPrefix = new Map()
  for (const { row, region } of resolved) {
    if (!region) continue
    const prefix = row[0].slice(0, 3)
    const group = byPrefix.get(prefix) || new Map()
    group.set(row[0], region)
    byPrefix.set(prefix, group)
  }
  const knownPrefixes = new Map()
  for (const [prefix, group] of byPrefix) {
    const labels = new Set(group.values())
    if (group.size >= 3 && labels.size === 1) knownPrefixes.set(prefix, labels.values().next().value)
  }

  const entries = new Map()
  const conflicts = new Set()
  for (const { row, region: knownRegion } of resolved) {
    const region = knownRegion || knownPrefixes.get(row[0].slice(0, 3))
    const homepage = httpsWebsite(row[13])
    if (!homepage || !region || !row[3]) continue
    const id = row[0]
    const kind = [row[7], row[6]].find((value) => value && !/^отсутств|^нет$/iu.test(value))
    const existing = entries.get(id)
    if (existing && (existing.url !== homepage || existing.region !== region)) {
      conflicts.add(id)
      continue
    }
    if (!existing) {
      entries.set(id, {
        id,
        name: row[3],
        shortName: row[4] || null,
        region,
        url: homepage,
        kinds: new Set(),
      })
    }
    if (kind) entries.get(id).kinds.add(kind)
  }

  return [...entries.values()]
    .filter((entry) => !conflicts.has(entry.id))
    .map(({ kinds, ...entry }) => ({
      ...entry,
      kind: [...kinds].sort().join(' · ') || 'Организация инфраструктуры поддержки',
    }))
}

export const regionalDirectory = {
  id: 'regional-directory',
  name: 'Корпорация МСП · реестр региональных организаций',
  url,
  hosts: [datasetHost],
  directory: true,
  async collect({ get, regions = [] }) {
    if (!regions.length) throw Error('Сначала требуется справочник регионов')
    const { sourceUrl, asOf } = currentDataset(await get(url))
    const operators = parseRegionalDirectory(await get(sourceUrl), regions)
    if (!operators.length) throw Error('В реестре не найдено адресов организаций')
    return { sourceUrl, asOf, operators, issues: [] }
  },
}

export default regionalDirectory

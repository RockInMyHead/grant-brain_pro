import { load } from 'cheerio/slim'

// Public pages of «Стыковка», a secondary index. The primary URLs are linked,
// not requested or verified here. Never treat an indexed record as an open call.
const indexUrl = 'https://xn--80acbojfkb5ad5akc0k.xn--p1ai/support'
const months =
  'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ')
const clean = (text) => text.replace(/\s+/gu, ' ').trim()

function snapshotDate($) {
  // The paragraph also dates the separate MSP organisation register.
  const source = $('p.sp-src')
    .filter((_, p) => $(p).find('a[href="https://gisp.gov.ru/nmp/"]').length > 0)
    .first()
    .text()
  const date = clean(source).match(/ГИСП\)?,? выгрузка (\d{1,2}) ([а-я]+) (\d{4})/iu)
  if (!date) throw new Error('В индексе ГИСП не найдена дата выгрузки.')
  const [, day, name, year] = date
  const month = months.indexOf(name.toLowerCase())
  const value = new Date(Date.UTC(Number(year), month, Number(day)))
  if (month < 0 || value.getUTCMonth() !== month) throw new Error('Некорректная дата выгрузки ГИСП.')
  return value.toISOString().slice(0, 10)
}

// All tabs, including the ones hidden on first paint, ship as JSON for the
// public page. Read only plain data from the matching section, never execute JS.
function records($, section, expected) {
  if (expected > 0 && !$('#' + section).length) {
    throw new Error('В открытом каталоге нет раздела навигатора ГИСП.')
  }
  let payload = ''
  $('script').each((_, element) => {
    const match = $(element)
      .text()
      .trim()
      .match(/^self\.__next_f\.push\((\[1,[\s\S]*\])\);?$/u)
    if (match) payload += JSON.parse(match[1])[1]
  })
  const rows = []
  function visit(value) {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value.groups)) {
      for (const group of value.groups) {
        if (!Array.isArray(group.items)) throw new Error('Изменился формат групп ГИСП.')
        rows.push(...group.items)
      }
      return
    }
    for (const child of Object.values(value)) visit(child)
  }
  for (const line of payload.split('\n')) {
    // Streamed server components can put the tabs on a separate JSON line
    // from their heading. Ignore the unrelated navigation groups.
    if (!line.includes('"groups":') || !line.includes('https://gisp.gov.ru/nmp/measure/')) continue
    visit(JSON.parse(line.slice(line.indexOf(':') + 1)))
  }
  if (!Number.isInteger(expected) || rows.length !== expected) {
    throw new Error(`Неполная выгрузка ГИСП. Получено ${rows.length} из ${expected} записей.`)
  }
  for (const row of rows) {
    const validLevel =
      section === 'sp-fed' ? ['federal', 'institute'].includes(row?.level) : row?.level === 'regional'
    if (
      !validLevel ||
      typeof row?.title !== 'string' ||
      !clean(row.title) ||
      typeof row.url !== 'string' ||
      !/^https:\/\/gisp\.gov\.ru\/nmp\/measure\/\d+\/?$/u.test(row.url)
    ) {
      throw new Error('Неверный уровень, название или адрес карточки ГИСП.')
    }
  }
  return rows
}

function measureType(title, kind) {
  // The grouping is topical. Compensation for interest on a loan, for
  // example, can be tagged "loan" even though the instrument is a subsidy.
  if (/акселер(атор|аци)/iu.test(title)) return 'Акселератор'
  if (/^(?:микро)?грант|предоставлени[ея] (?:микро)?грант/iu.test(title)) return 'Грант'
  if (/[сc]убсиди|возмещение (?:части )?затрат/iu.test(title)) return 'Субсидия'
  if (/гаранти|поручительств|консультир|обучени|лизинг/iu.test(title)) return 'Поддержка'
  if (/(?:за[её]м|займ|микрофинансовый продукт|кредитовани|льготный кредит)/iu.test(title))
    return 'Займ'
  return { grant: 'Грант', loan: 'Займ', subsidy: 'Субсидия' }[kind] ?? 'Поддержка'
}

function amount(text) {
  // Accept a single explicit ceiling in roubles, never the project budget,
  // minimum, rate, or maximum across multiple stages.
  const matches = [
    ...text.matchAll(
      /(?:сумма|размер) (?:займа|микрозайма|гранта|субсидии)\s*[:—–-]?\s*(?:от [\d ,.]+\s*(?:тыс|млн|млрд)?\.?\s*)?(?:до|не более) (\d{1,3}(?: \d{3})+|\d+)([.,]\d+)?\s*(тыс|млн|млрд)?\.?\s*(?:руб|₽)/giu,
    ),
  ]
  if (matches.length !== 1) return null
  const [, units, fraction, scale] = matches[0]
  const value =
    Number(units.replaceAll(' ', '') + (fraction || '').replace(',', '.')) *
    ({ тыс: 1e3, млн: 1e6, млрд: 1e9 }[scale?.toLowerCase()] ?? 1)
  return Number.isSafeInteger(value) && value > 0 ? { value, evidence: matches[0][0] } : null
}

function normalize(row, region, sourceUrl) {
  const title = clean(row.title)
  // Exclude personal benefits and transfers to public budgets rather than businesses.
  if (
    /стипенди|субъектам (?:РФ|Российской Федерации)|поддержка субъектов Российской Федерации|бюджетам (?:субъектов|муниципальных)/iu.test(
      title,
    ) ||
    (/физическим лицам|гражданам|населению|пенсионерам|студентам/iu.test(title) &&
      !/предпринимател|самозанят|профессиональн[а-я]* доход|субъектам МСП|производителям/iu.test(title))
  )
    return null
  if (
    region === 'Вся Россия' &&
    /(?:ДФО|СКФО|Дальневосточн|приграничн|новых субъектов|арктической зон)/iu.test(title)
  )
    region = null
  const facts = typeof row.canGet === 'string' ? clean(row.canGet) : ''
  const operator = typeof row.operator === 'string' ? clean(row.operator) : ''
  const ceiling = amount(facts)
  return {
    title,
    url: row.url.replace(/\/$/u, ''),
    sourceUrl,
    type: /(?:микро)?займа/i.test(ceiling?.evidence || '')
      ? 'Займ'
      : /гранта/i.test(ceiling?.evidence || '')
        ? 'Грант'
        : /субсидии/i.test(ceiling?.evidence || '')
          ? 'Субсидия'
          : measureType(title, row.kind),
    description: operator ? `Оператор — ${operator}` : null,
    indexSummary: facts || null,
    evidence: ceiling?.evidence ?? title.slice(0, 125),
    region,
    deadline: null,
    start: null,
    period: null,
    status: 'unknown',
    max: ceiling?.value ?? null,
  }
}

export default {
  id: 'gisp-index',
  name: 'Стыковка · индекс ГИСП',
  url: indexUrl,
  secondary: true,
  async collect({ get }) {
    const $ = load(await get(indexUrl))
    const asOf = snapshotDate($)
    const fed = clean($('#sp-fed').next('.sp-sub').text())
    const fedCount = Number(
      fed.match(/([\d ]+) записей открытого навигатора/iu)?.[1].replaceAll(' ', ''),
    )
    if (!fedCount || !/во всех регионах/iu.test(fed))
      throw new Error('Не найден раздел федеральных мер ГИСП.')
    const items = new Map()
    for (const row of records($, 'sp-fed', fedCount)) {
      const item = normalize(row, 'Вся Россия', indexUrl)
      if (item) items.set(item.url, item)
    }

    const links = $('th[scope="row"] a[href^="/support/"]').toArray()
    if (!links.length) throw new Error('В индексе ГИСП не найдена таблица регионов.')
    const regions = []
    const seen = new Set()
    for (const link of links) {
      const path = $(link).attr('href')
      const name = clean($(link).text())
      if (!/^\/support\/[a-z0-9-]+$/u.test(path) || !name || seen.has(path))
        throw new Error('Изменился формат таблицы регионов ГИСП.')
      seen.add(path)
      const url = new URL(path, indexUrl).href
      const region = { name, url, count: 0, error: null }
      regions.push(region)
      try {
        // get owns rate limiting and retries. Fetch only one region at a time.
        const page = load(await get(url))
        if (clean(page('h1').first().text()) !== name || snapshotDate(page) !== asOf) {
          throw new Error('Не совпадает название региона или дата выгрузки ГИСП.')
        }
        const count = clean($(link).closest('tr').find('td').eq(1).text())
        if (!/^\d+$/u.test(count)) throw new Error('Не указано число региональных мер.')
        const list = records(page, 'sp-gisp', Number(count))
        const unique = new Set()
        for (const row of list) {
          const item = normalize(row, name, url)
          if (!item || unique.has(item.url)) continue
          const existing = items.get(item.url)
          if (!existing) items.set(item.url, item)
          else if (existing.sourceUrl === indexUrl) continue
          else {
            existing.regions = [...new Set([...(existing.regions ?? [existing.region]), name])]
            existing.region = null
          }
          unique.add(item.url)
        }
        region.count = unique.size
      } catch (error) {
        region.error = String(error.message || error).slice(0, 220)
      }
    }
    if (regions.every((region) => region.error))
      throw new Error('Не получены региональные данные ГИСП. ' + regions[0].error)
    return {
      items: [...items.values()],
      asOf,
      regions,
      partial: regions.some((region) => region.error),
    }
  },
}

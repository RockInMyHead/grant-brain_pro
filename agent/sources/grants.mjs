import { load } from 'cheerio/slim'
import { clean, dateParts, windowStatus } from '../accelerator-utils.mjs'

const url = 'https://fasie.ru/programs/prioritet/'
const operator = 'Фонд содействия инновациям'

function grantLimit(terms) {
  // Only the grant itself, never turnover ceilings or co-funding requirements.
  const match =
    /размер гранта\s*[:—–-]?\s*(?:до\s*)?(\d+(?: \d{3})*(?:[.,]\d+)?)\s*(млн|тыс)?\.?\s*(?:руб|₽)/i.exec(
      terms,
    )
  if (!match) return null
  const amount = Number(match[1].replaceAll(' ', '').replace(',', '.'))
  const factor = { тыс: 1e3, млн: 1e6 }[match[2]?.toLowerCase()] ?? 1
  return amount > 0 && Number.isSafeInteger(amount * factor) ? amount * factor : null
}

function intake(text) {
  const closed = /заверш[её]н|закончен|не вед[её]тся|закрыт|прекращ[её]н|отмен[её]н/i.test(text)
  const accepting = /при[её]м заявок|заявки принимаются/i.test(text)
  const dates = [...text.matchAll(/\d{1,2}(?:\.\d{2}\.|\s+[а-яё]+\s+)20\d{2}/gi)]
  const first = dates[0]
  const last = dates.at(-1)
  const before = (match) => text.slice(0, match.index).toLowerCase()
  const from =
    first && /(?:^|\s)с\s*(?:\d{1,2}:\d{2}\s*(?:\(мск\))?\s*)?$/.test(before(first))
      ? dateParts(first[0])
      : null
  const to =
    last && /(?:^|\s)(?:до|по)\s*(?:\d{1,2}:\d{2}\s*(?:\(мск\))?\s*)?$/.test(before(last))
      ? dateParts(last[0])
      : null
  const deadline = to?.date ?? null
  const time = /(?:до|по)\s+([01]?\d|2[0-3]):([0-5]\d)\s*\(?мск/i.exec(text)
  const deadlineAt =
    time && deadline ? deadline + 'T' + time[1].padStart(2, '0') + ':' + time[2] + ':00+03:00' : null
  let status = windowStatus({ from, to, deadlineAt, accepting })
  if (closed) status = 'closed'
  else if (!to && /при[её]м заявок (?:открыт|продолжается|ид[её]т)/i.test(text)) status = 'open'
  const period =
    !deadline && /\d|срок|квартал|весн|зим|летом|осен|ежегод|постоян/i.test(text) ? text : null
  return { status, start: from?.date ?? null, deadline, deadlineAt, period }
}

function labeledTerm(terms, label) {
  const parts = terms.split(/(размер гранта|софинансирование|участники)\s*:/iu)
  for (let index = 1; index < parts.length; index += 2) {
    if (parts[index].toLowerCase() === label) return clean(parts[index + 1]) || null
  }
  return null
}

function competitionLinks($, row) {
  const links = new Map()
  for (const anchor of $(row).find('a[href]').toArray()) {
    const href = $(anchor).attr('href')
    const label = clean($(anchor).text())
    if (!href || href.startsWith('#') || !label) continue
    let target
    try {
      target = new URL(href, url)
    } catch {
      continue
    }
    // Only links attached to this competition by the Fund, on its own domain.
    if (
      target.protocol !== 'https:' ||
      !['fasie.ru', 'www.fasie.ru'].includes(target.hostname) ||
      target.username ||
      target.password ||
      target.port
    )
      continue
    links.set(target.href, { label, url: target.href })
  }
  return [...links.values()]
}

export default {
  id: 'grants',
  name: operator,
  url,
  async collect({ get }) {
    const $ = load(await get(url))
    $('br').replaceWith(' ')
    const federal = /федеральных проектов/i.test($('.program-banner img').attr('alt') || '')
    const items = []
    for (const table of $('.table-konkurs table').toArray()) {
      const section = $(table).closest('section')
      const id = section.attr('id')?.replace('content-', '')
      const theme = clean(
        $('label[for]')
          .filter((_, el) => $(el).attr('for') === id)
          .text(),
      )
      const rows = $(table).find('tr').toArray()
      const columns = $(rows.shift())
        .children('th,td')
        .map((_, cell) => clean($(cell).text()).toLowerCase())
        .get()
      const titleIndex = columns.indexOf('конкурс')
      const termsIndex = columns.indexOf('основные условия')
      const statusIndex = columns.indexOf('текущий статус')
      const topicsIndex = columns.findIndex((title) => title.startsWith('тематические направления'))
      if (!rows.length || Math.min(titleIndex, termsIndex, statusIndex) < 0) {
        throw new Error('ФСИ: изменилась структура таблицы конкурсов')
      }
      for (const row of rows) {
        const cells = $(row).children('td')
        const title = clean(cells.eq(titleIndex).text())
        const conditions = clean(cells.eq(termsIndex).text())
        const state = clean(cells.eq(statusIndex).text())
        if (!title || !conditions || !state) throw new Error('ФСИ: неполные сведения о конкурсе')
        const terms = conditions.split(/Больше информации|Подробнее/i)[0].trim()
        const description = [theme, terms].filter(Boolean).join('. ')
        const cofunding = labeledTerm(terms, 'софинансирование')
        const overview = [theme, cofunding && 'Софинансирование — ' + cofunding]
          .filter(Boolean)
          .join('. ')
        items.push({
          key: title
            .toLowerCase()
            .replace(/[–—]/g, '-')
            .replace(/\s*-\s*/g, '-'),
          type: 'Грант',
          title,
          url,
          description,
          evidence: state.slice(0, 150),
          region: federal ? 'Вся Россия' : null,
          max: grantLimit(terms),
          ...intake(state),
          details: {
            asOf: null,
            overview,
            operator,
            eligibility: labeledTerm(terms, 'участники'),
            uses: topicsIndex >= 0 ? clean(cells.eq(topicsIndex).text()) || null : null,
            stages: [],
            links: competitionLinks($, row),
          },
        })
      }
    }
    if (!items.length) throw new Error('ФСИ: таблицы с конкурсами не найдены')
    return { items }
  },
}

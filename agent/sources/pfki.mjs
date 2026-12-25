import { load } from 'cheerio/slim'
import { clean, dateParts, windowStatus } from '../accelerator-utils.mjs'

const origin = 'https://xn--80aeeqaabljrdbg6a3ahhcl4ay9hsa.xn--p1ai'
const url = origin + '/news'
const recruitment = /набор|при[её]м заявок|регистраци|подать заявку|заявки принимаются/i
const accelerator = /акселерато[рp]|акселерационн/i

async function announcements(get) {
  // The publisher excludes /news/page/* from crawling. Track the public front
  // page and already discovered article URLs, always re-reading each article.
  const articles = new Set([origin + '/news/8877'])
  const $ = load(await get(url))
  const cards = $('a[href^="/news/"]').filter((_, a) => /^\/news\/\d+$/.test(a.attribs.href))
  if (!cards.length) throw Error('ПФКИ: нет карточек в ленте новостей')
  cards.each((_, a) => {
    const label = clean($(a).text())
    if (accelerator.test(label) && recruitment.test(label)) articles.add(origin + a.attribs.href)
  })
  return articles
}

function closing(text) {
  // Only trust a time explicitly attributed to Moscow. Never use the date of
  // notification of results, which the announcement also contains.
  const match =
    /(?:^|\s)до\s+(?:(\d{1,2}):(\d{2})\s*\(МСК\)\s+)?(\d{1,2} [а-яё]+ 20\d{2})(?: г(?:ода)?)?(?: включительно)?[.!]?$/i.exec(
      text,
    )
  if (!match) return {}
  const [, h, m, date] = match
  const to = dateParts(date)
  if (!to?.date || +h > 23 || +m > 59) return {}
  const deadlineAt = h ? to.date + 'T' + h.padStart(2, '0') + ':' + m + ':00+03:00' : null
  return { to, deadlineAt }
}

function parseArticle(html, link) {
  const $ = load(html)
  const title = clean($('main h1,main h2').first().text())
  const paragraphs = $('article p')
    .map((_, p) => clean($(p).text()))
    .get()
  if (!title || !paragraphs.length) throw new Error('ПФКИ: изменилась структура объявления ' + link)
  if (!accelerator.test(title) || !recruitment.test(title)) return null
  const sentences = paragraphs.flatMap((p) => p.split(/(?<=[.!?])\s+/))
  const eligibility = sentences.find((s) => /подать заявку.*могут|к участию.*приглашаются/i.test(s))
  const evidence = sentences.find((s) =>
    /заявки принимаются до|при[её]м заявок.*до|подать заявку.*до\s+\d/i.test(s),
  )
  if (!evidence || !eligibility) throw new Error('ПФКИ: не удалось разобрать приём заявок ' + link)
  const { to, deadlineAt } = closing(evidence)
  const description = eligibility.replace(/^Подать заявку на обучение могут /i, 'Для кого — ')
  const form = $('article a[href^="https://forms.yandex.ru/u/"]').first().attr('href')
  const programme = paragraphs.filter((p) => /^[—–-]\s/.test(p))
  const limits = paragraphs.find((p) => /подать заявку.*может только один представитель/i.test(p))
  return {
    title,
    url: link,
    type: 'Акселератор',
    description,
    evidence,
    region: /из (?:любого региона|всех регионов) России/i.test(eligibility) ? 'Вся Россия' : null,
    deadline: to?.date ?? null,
    deadlineAt: deadlineAt ?? null,
    start: null,
    status: windowStatus({
      to,
      deadlineAt,
      accepting: /заявки принимаются|открыт набор|продолжается набор/i.test(title + ' ' + evidence),
    }),
    period: to ? null : evidence,
    max: null,
    details: {
      operator: 'Президентский фонд культурных инициатив',
      overview: sentences.find((sentence) => /поможет.*доработать проект/i.test(sentence)),
      eligibility: [eligibility, limits].filter(Boolean).join(' '),
      uses: programme.join(' ') || null,
      links: form ? [{ label: 'Форма заявки ПФКИ', url: form }] : [],
    },
  }
}

export default {
  id: 'pfki',
  name: 'ПФКИ',
  url,
  async collect({ get, known = [] }) {
    const links = await announcements(get)
    for (const link of known) if (link.startsWith(origin + '/news/')) links.add(link)
    const items = [],
      issues = []
    for (const link of links) {
      try {
        const item = parseArticle(await get(link), link)
        if (item) items.push(item)
      } catch (e) {
        issues.push(e.message)
      }
    }
    return { items, issues }
  },
}

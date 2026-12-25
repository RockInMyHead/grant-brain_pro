import { load } from 'cheerio/slim'
import { clean } from '../accelerator-utils.mjs'

const url = 'https://frp74.ru/loans/'
const operator = 'Фонд развития промышленности Челябинской области'
const targetOperator = /^Оператор\s*[—–-]\s*ФОНД РАЗВИТИЯ ПРОМЫШЛЕННОСТИ ЧЕЛЯБИНСКОЙ ОБЛАСТИ$/iu
const canonical = (value) => clean(value).toLowerCase().replaceAll('ё', 'е')
const quotedName = (title) => title.match(/[«"]([^»"]+)[»"]/)?.[1] ?? ''

function programmeKey(title, joint) {
  const quoted = canonical(quotedName(title))
  if (!quoted) return null
  const name = quoted.replace(/\s+с регфондами$/u, '')
  const label =
    joint && name === 'производительность труда' ? 'повышение производительности труда' : name
  return (joint ? 'joint:' : 'regional:') + label
}

function indexMatches(targets) {
  const matches = new Map()
  for (const target of targets) {
    if (!targetOperator.test(target.description ?? '') || target.region !== 'Челябинская область')
      continue
    const title = canonical(target.title)
    const joint = title.startsWith('совместные займы фрп с рфрп челябинской области по программе')
    const regional =
      title.startsWith('финансирование по программе') && title.endsWith('фрп челябинской области')
    if (!joint && !regional) continue
    const key = programmeKey(target.title, joint)
    if (key) matches.set(key, matches.has(key) ? null : target)
  }
  return matches
}

function loanOptions($) {
  const cells = $('.loan-params .column')
    .toArray()
    .map((element) => {
      const block = $(element).clone()
      block.find('br').replaceWith(' ')
      return { text: clean(block.text()), number: clean(block.find('.text6x').first().text()) }
    })
  const amount = cells.find(({ text }) => /^Сумма займа\s*\(млн/i.test(text))
  const range = amount?.number.match(/^(\d+(?:[.,]\d+)?)\s*[-–—]\s*(\d+(?:[.,]\d+)?)$/u)
  const months = cells
    .find(({ text }) => /^Срок займа\s*\(мес\./i.test(text))
    ?.number.match(/^\d+/u)?.[0]
  const rates = cells
    .filter(({ text }) => /^\d+(?:[.,]\d+)?\s*%\s*(?:годовых|при|на весь срок)/iu.test(text))
    .slice(0, 3)
    .map(({ text }) => text)
  const max = range ? Math.round(Number(range[2].replace(',', '.')) * 1000000) : null
  return {
    max,
    evidence: amount ? amount.text : null,
    terms: [
      range && 'Сумма займа от ' + range[1] + ' до ' + range[2] + ' млн ₽.',
      months && 'Срок займа по условиям фонда — до ' + months + ' мес.',
      ...rates.map((rate) => rate.replace(/[.\s]+$/u, '') + '.'),
    ]
      .filter(Boolean)
      .join(' '),
  }
}

function documents($, page) {
  const links = new Map()
  $('.documents-download li a[href]').each((_, anchor) => {
    const parent = $(anchor).closest('li').clone()
    parent.find('a').remove()
    const label = clean(parent.text())
    const documentUrl = new URL($(anchor).attr('href'), page)
    if (
      !label ||
      documentUrl.protocol !== 'https:' ||
      documentUrl.username ||
      documentUrl.password ||
      !['frp74.ru', 'bod.frprf.ru', 'frprf.ru'].includes(documentUrl.hostname)
    )
      return
    links.set(documentUrl.href, { label, url: documentUrl.href })
  })
  const priority = ({ label }) =>
    /стандарт фонда|чек-лист|перечень документов/i.test(label)
      ? 0
      : /типовые формы|документ.*заявк/i.test(label)
        ? 1
        : 2
  return [...links.values()].sort((a, b) => priority(a) - priority(b)).slice(0, 10)
}

function parsePage(html, page, card, index) {
  const $ = load(html)
  const title = clean($('h1').first().text())
  const overview =
    clean($('.h1-container').next('.text-content').text()) ||
    clean($('.text-content blockquote, .text-content p').first().text())
  const joint = /с регфондами/iu.test(card.title)
  const key = programmeKey(card.title, joint)
  if (!title || !key || key !== programmeKey(title, joint) || !overview) {
    throw Error('Страница фонда не соответствует программе: ' + page)
  }
  const options = loanOptions($)
  const allowedUses = $('h2, h3')
    .filter((_, heading) => /На что можно потратить деньги/i.test($(heading).text()))
    .first()
  const uses = allowedUses.length
    ? clean(
        allowedUses
          .parent()
          .find('li')
          .map((_, li) => clean($(li).text()))
          .get()
          .join('; '),
      )
    : null
  const links = documents($, page)
  if (!options.max && !links.length) throw Error('Нет подтверждённых условий или документов: ' + page)
  const matched = index.get(key)
  if (matched === null) throw Error('Для программы найдено несколько одинаковых карточек: ' + title)
  return {
    title,
    url: page,
    ...(matched ? { detailsFor: matched.url, authoritative: true } : {}),
    region: 'Челябинская область',
    type: 'Займ',
    status: 'unknown',
    max: options.max,
    description: overview,
    evidence: options.evidence ?? title,
    details: {
      overview,
      operator,
      eligibility: null,
      terms: options.terms || null,
      uses,
      stages: [],
      links,
    },
  }
}

export default {
  id: 'frp74',
  url,
  name: operator,
  targetOperator,
  async collect({ get, targets = [] }) {
    const $ = load(await get(url))
    const cards = new Map()
    $('.rotating-cards > a.item[href]').each((_, element) => {
      const page = new URL($(element).attr('href'), url)
      const title = clean($(element).find('.title').text())
      if (page.origin === new URL(url).origin && page.pathname.startsWith('/loans/') && title)
        cards.set(page.href, { title })
    })
    $('.main-menu a[href^="/loans/"]').each((_, element) => {
      const href = $(element).attr('href')
      const title = clean($(element).text())
      if (!/^\/loans\/[a-z0-9-]+\/$/u.test(href) || !quotedName(title)) return
      const page = new URL(href, url)
      if (!cards.has(page.href)) cards.set(page.href, { title })
    })
    if (!cards.size) throw Error('На сайте фонда не найдены карточки займов')
    const index = indexMatches(targets)
    const items = []
    const issues = []
    for (const [page, card] of cards) {
      try {
        items.push(parsePage(await get(page), page, card, index))
      } catch (error) {
        issues.push(page + ' — ' + error.message)
      }
    }
    if (!items.length) throw Error(issues[0] ?? 'Не удалось прочитать ни одной программы фонда')
    return { items, partial: issues.length > 0, issues }
  },
}

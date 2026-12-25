import { load } from 'cheerio/slim'
import { clean } from '../accelerator-utils.mjs'

const url = 'https://credit-fond.ru/poruchitelstva-fonda/'
const name = 'Фонд содействия кредитованию малого и среднего бизнеса Санкт-Петербурга'
const region = 'Санкт-Петербург'

function links($, page) {
  const result = new Map()
  $('a[href]').each((_, a) => {
    let target
    try {
      target = new URL($(a).attr('href'), page)
    } catch {
      return
    }
    const label = clean($(a).text())
    if (
      target.origin !== new URL(url).origin ||
      !/^\/wp-content\/uploads\/.*\.(?:pdf|docx?|xlsx?)$/iu.test(target.pathname) ||
      !/регламент|условия|процедура|инструкция|договор|заявка|партн[её]р/iu.test(label)
    )
      return
    result.set(target.href, { label, url: target.href })
  })
  return [...result.values()].slice(0, 10)
}

function requirements($, main) {
  const intro = main
    .find('p')
    .filter((_, p) => /^требования к за[её]мщикам/iu.test(clean($(p).text())))
    .first()
  return intro
    .nextAll('ul,ol')
    .first()
    .find('li')
    .toArray()
    .map((li) => clean($(li).text()))
    .join(' ')
}

function parse(html, page) {
  const $ = load(html)
  const main = $('main').first()
  const heading = clean(main.find('h2').first().text())
  const title = heading.charAt(0) + heading.slice(1).toLowerCase()
  const paragraphs = main
    .find('p')
    .toArray()
    .map((p) => clean($(p).text()))
  const size = paragraphs.find((line) => /поручительств.*\d+\s*млн/iu.test(line))
  const amount = /(?:до\s+|не превышающим\s+)([\d,.]+)\s*млн\.?\s*руб/iu.exec(size ?? '')
  const limit = amount ? Math.round(Number(amount[1].replace(',', '.')) * 1_000_000) : null
  const overview =
    size || paragraphs.find((line) => /программ[ае]|соглашение о сотрудничестве/iu.test(line)) || title
  const fee = paragraphs.find((line) => /^размер вознаграждения фонда/iu.test(line))
  const eligibility = requirements($, main)
  const docs = links($, page)
  if (!/поручительств/iu.test(title) || !eligibility || !docs.length) {
    throw Error('Не обнаружены требования или документы поручительства')
  }
  return {
    url: page,
    title,
    region,
    type: 'Поддержка',
    status: 'unknown',
    max: limit,
    description: overview,
    evidence: size || title,
    details: { overview, operator: name, eligibility, terms: fee, stages: [], links: docs },
  }
}

export default {
  id: 'regional-petersburg-guarantees',
  name,
  url,
  async collect({ get }) {
    const $ = load(await get(url))
    const pages = new Set()
    $('main a[href]').each((_, x) => {
      const link = new URL($(x).attr('href'), url)
      if (
        link.href !== url &&
        link.href.startsWith(url) &&
        /^\/poruchitelstva-fonda\/(?:poruchitelstva-po-|zontichnye-)[a-z-]+\/$/u.test(link.pathname)
      ) {
        pages.add(link.href)
      }
    })
    if (!pages.size) throw Error('На странице нет прямых ссылок на виды поручительства')
    const items = [],
      issues = []
    for (const page of pages) {
      try {
        items.push(parse(await get(page), page))
      } catch (error) {
        issues.push(page + ' · ' + error.message)
      }
    }
    if (!items.length) throw Error(issues[0] || 'Не удалось прочитать ни одной карточки фонда')
    return { items, issues, partial: issues.length > 0 }
  },
}

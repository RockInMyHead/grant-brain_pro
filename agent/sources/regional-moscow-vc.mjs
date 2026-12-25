import { load } from 'cheerio/slim'
import { clean, dateParts, windowStatus } from '../accelerator-utils.mjs'

const url = 'https://www.moscow.vc/investors/angel-grants/'
const operator = 'Фонд «Московский инновационный кластер»'
const targetOperator = /^Оператор\s*[—–-]\s*ФОНД МИК$/iu
const titleKey = (value) =>
  clean(value)
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[^а-я0-9]+/gu, ' ')
    .trim()

export default {
  id: 'regional-moscow-vc',
  name: 'Московский венчурный фонд',
  url,
  targetOperator,
  async collect({ get, targets = [] }) {
    const $ = load(await get(url))
    const title = clean($('.phero h1').first().text())
    const audience = $('#angel-fit li')
      .toArray()
      .map((node) => clean($(node).text()))
      .filter(Boolean)
    const overview = clean($('.phero__lead').first().text())
    if (!/^Гранты бизнес-ангелам$/iu.test(title) || !audience.length || !overview) {
      throw Error('На сайте фонда не обнаружены условия гранта бизнес-ангелам')
    }

    const funding = $('.phero dl > div')
      .toArray()
      .map((node) => ({
        label: clean($(node).find('dt').text()),
        value: clean($(node).find('dd').text()),
      }))
    const lead = funding.map(({ label, value }) => label + ' — ' + value).join('; ')
    const max = /общий предел в год\s*[—–-]?\s*до\s*([\d.,]+)\s*млн\s*руб/iu.exec(lead)
    const amount = max ? Math.round(Number(max[1].replace(',', '.')) * 1_000_000) : null
    const window = clean($('#angel-apply').text())
    const date =
      /(?:текущий отбор\s*[—–-]?\s*до|при[её]м заявок\s*[—–-]?\s*до)\s*(\d{1,2}\s+[а-яё]+\s+20\d{2})/iu.exec(
        window,
      )
    const to = date ? dateParts(date[1]) : null

    const links = new Map()
    $('#angel-documents a[href], #angel-apply a[href]').each((_, node) => {
      const href = new URL($(node).attr('href'), url)
      const label = clean($(node).text())
      if (href.protocol === 'https:' && href.hostname === 'i.moscow' && label) {
        links.set(href.href, { label, url: href.href })
      }
    })
    const documents = $('#angel-documents dl dd')
      .toArray()
      .map((node) => clean($(node).text()))
      .filter(Boolean)
      .join(' · ')
    const match = targets.filter(
      (p) =>
        p.region === 'Москва' &&
        p.type === 'Грант' &&
        titleKey(p.title) === 'грант для возмещения инвестиций бизнес ангелам' &&
        targetOperator.test(p.description ?? ''),
    )
    if (match.length > 1) throw Error('Карточка гранта в каталоге неоднозначна')
    return {
      items: [
        {
          url,
          title,
          type: 'Грант',
          region: 'Москва',
          max: amount,
          status: to?.date ? windowStatus({ to, accepting: true }) : 'unknown',
          deadline: to?.date ?? null,
          description: overview,
          evidence: date?.[0] ?? title,
          ...(match.length && { detailsFor: match[0].url, authoritative: true }),
          details: {
            overview,
            operator,
            eligibility: audience.join(' '),
            terms: (lead + '. ' + clean($('.angel-tax-note').text())).trim(),
            documents: documents || null,
            stages: [],
            links: [...links.values()],
          },
        },
      ],
    }
  },
}

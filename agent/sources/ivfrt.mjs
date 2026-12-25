import { load } from 'cheerio/slim'
import { clean } from '../accelerator-utils.mjs'

const formsUrl = 'https://app.ivfrt.ru/'
const announcementUrl =
  'https://ivfrt.ru/news/est-ideya-dlya-startapa-ideya-1000-obnovilas-shansy-vyigrat-do-9-mln-rubley-stali-eshchye-bolshe/'
const stageAmountsUrl =
  'https://ivfrt.ru/news/utverzhdeny-itogi-konkursov-start-1-i-start-3-programmy-podderzhki-innovatsionnykh-proektov-ideya-10/'
const eligibilityUrl =
  'https://ivfrt.ru/news/ivf-rt-obyavil-o-nachale-priema-zayavok-na-konkurs-start-2/'
const registryUrl = 'https://gisp.gov.ru/nmp/measure/9929424'
const programName = /идея[\s‐‑–—-]*1000/iu
const phase = /старт[\s‐‑–—-]*([1-3])(?!\d)/iu

function readRelease(html) {
  const $ = load(html)
  const headline = clean($('.team-title h2').text())
  const content = clean($('.news-wrapper__pages .news-row').text())
  const [day, month, year] = clean($('.news-wrapper__pages .news-data').first().text()).split('.')
  if (!headline || !programName.test(headline + ' ' + content) || !/^\d{4}$/.test(year || '')) {
    throw Error('Публикация фонда об «Идее-1000» не распознана')
  }
  return { content, date: [year, month, day].join('-') }
}

function readStageAmounts(content) {
  const stages = []
  const expressions =
    /на этапе\s+«(старт[\s‐‑–—-]*[1-3])»[^.]{0,100}?\sпо\s+(\d+(?:[.,]\d+)?)\s*млн\.?\s*рублей/giu
  for (const [, name, amount] of content.matchAll(expressions)) {
    stages.push({
      name: 'Старт-' + phase.exec(name)[1],
      amount: Math.round(Number(amount.replace(',', '.')) * 1_000_000),
    })
  }
  if (new Set(stages.map((stage) => stage.name)).size !== 3) {
    throw Error('Не найдены три отдельных лимита в публикации фонда')
  }
  return stages.sort((a, b) => a.name.localeCompare(b.name))
}

export default {
  id: 'ivfrt',
  name: 'Инвестиционно-венчурный фонд Республики Татарстан',
  url: formsUrl,
  hosts: ['ivfrt.ru'],
  async collect({ get }) {
    const forms = load(await get(formsUrl))
    const program = forms('.concurs__info').filter((_, entry) =>
      programName.test(forms(entry).find('.concurs__title').text()),
    )
    const overview = clean(program.find('.concurs__text').first().text())
    const listed = program.find('a[href]').length > 0
    if (!overview || !listed) throw Error('На портале фонда не найдена форма «Идея-1000»')

    const announcement = readRelease(await get(announcementUrl))
    const archive = readRelease(await get(stageAmountsUrl))
    const eligibility = readRelease(await get(eligibilityUrl))
    const stages = readStageAmounts(archive.content)
    const cap = /финансированием\s+до\s+(\d+(?:[.,]\d+)?)\s+млн/iu.exec(announcement.content)
    const confirmsAmounts =
      cap &&
      Math.round(Number(cap[1].replace(',', '.')) * 1_000_000) ===
        stages.reduce((total, stage) => total + stage.amount, 0)
    const hasPrototypeRequirement =
      /готовый инновационный продукт или его опытный образец\s*\(MVP\)/iu.test(eligibility.content)
    const supportsCommercialization = /помощь в выходе на рынок/iu.test(announcement.content)
    const involvesEquity =
      /размер доли в уставном капитале компаний-победителей второй и третьей ступеней/iu.test(
        announcement.content,
      )
    const uses = [
      'Фонд финансирует разработку и развитие технологических проектов.',
      supportsCommercialization &&
        'Победителям «Старт-1» фонд также описывает помощь с выходом на рынок.',
      involvesEquity &&
        'Для второго и третьего этапов фонд предусматривает оценку доли в капитале компании.',
    ]
      .filter(Boolean)
      .join(' ')

    return {
      items: [
        {
          title: 'Идея-1000',
          url: formsUrl,
          detailsFor: registryUrl,
          type: 'Субсидия',
          status: 'unknown',
          region: 'Республика Татарстан',
          description:
            'Программа ИВФ РТ для развития инновационных проектов. Условия зависят от этапа конкурса.',
          evidence: overview,
          max: null,
          deadline: null,
          start: null,
          details: {
            operator: 'Инвестиционно-венчурный фонд Республики Татарстан',
            eligibility: hasPrototypeRequirement
              ? 'По условиям предыдущего отбора «Старт-2» участникам требовался готовый инновационный продукт или его опытный образец (MVP). Проверьте требования своего этапа в условиях нового отбора.'
              : null,
            uses,
            asOf: archive.date,
            stages: confirmsAmounts ? stages : [],
            links: [
              { label: 'Формы подачи заявки у фонда', url: formsUrl },
              { label: 'Условия и шаблон заявки в ГИСП', url: registryUrl + '/document' },
              { label: 'Обновление программы от фонда', url: announcementUrl },
              { label: 'Лимиты по этапам из публикации фонда', url: stageAmountsUrl },
              { label: 'Требования прошлого отбора «Старт-2»', url: eligibilityUrl },
            ],
          },
        },
      ],
    }
  },
}

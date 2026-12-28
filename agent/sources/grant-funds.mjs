import { load } from 'cheerio/slim'
import { clean } from '../accelerator-utils.mjs'

const url = 'https://fasie.ru/nizhny_novgorod/'
const calls = 'https://fasie.ru/programs/prioritet/'
const programList = 'https://fasie.ru/programs/'
const region = 'Нижегородская область'
const operator = 'Фонд содействия инновациям'

// The regional directory entry represents a family of national competitions.
// Use the operator's current regional contact, without asserting a single
// application window, cap or open status for the whole family.
export default {
  id: 'grant-funds',
  name: 'Фонд содействия инновациям · Нижегородская область',
  url,
  async collect({ get }) {
    const $ = load(await get(url))
    const profile = $('.region-detail')
    const office = clean(profile.children('p').first().text())
    const contacts = profile
      .find('.address_info_cover li span')
      .toArray()
      .map((el) => clean($(el).text()))
    if (clean(profile.children('h3').first().text()) !== region || !office || !contacts.length)
      throw Error('ФСИ не подтвердил представительство в Нижегородской области')
    const list = load(await get(programList))
    const intent = /Фонд реализует программы инновационного развития[^.]*\./iu.exec(
      clean(list('body').text()),
    )?.[0]
    if (!intent) throw Error('Изменилось описание программ ФСИ')
    const programs = load(await get(calls))
    programs('br').replaceWith(' ')
    const names = ['Старт-1', 'Старт-2', 'Студенческий стартап', 'Бизнес-Старт']
    const stages = []
    for (const tr of programs('.table-konkurs tr').toArray()) {
      const cells = programs(tr).children('td')
      const name = clean(cells.first().text())
      if (!names.includes(name)) continue
      const terms = clean(cells.eq(1).text())
      const amount = Number(/размер гранта:\s*(?:до\s*)?(\d+)\s*млн\s*руб/iu.exec(terms)?.[1]) * 1e6
      if (!Number.isSafeInteger(amount) || amount <= 0) continue
      const state = clean(cells.last().text())
      stages.push({ name, amount, description: state })
    }
    if (!stages.length) throw Error('ФСИ не подтвердил суммы по направлениям')
    const overview =
      'Жителям и компаниям региона доступны отдельные конкурсы Фонда содействия инновациям. По вопросам участия можно обратиться к региональному представителю. ' +
      office +
      ', ' +
      contacts.join(', ') +
      '.'
    return {
      items: [
        {
          title: 'Гранты Фонда содействия инновациям в Нижегородской области',
          type: 'Грант',
          region,
          url,
          detailsFor: 'https://gisp.gov.ru/nmp/measure/12448380',
          authoritative: true,
          status: 'unknown',
          max: null,
          start: null,
          deadline: null,
          period:
            'Каждый конкурс фонда принимает заявки по собственному графику. Сроки и статус по направлениям опубликованы в таблице конкурсов.',
          description: overview,
          evidence: region + ' · ' + office + ' · ' + intent,
          details: {
            asOf: null,
            operator,
            overview,
            eligibility:
              'Для студентов предусмотрен «Студенческий стартап». Для физических лиц и молодых компаний — «Старт-1», а для малых предприятий, завершивших первый этап программы, — «Старт-2».',
            terms:
              'Суммы приведены для отдельных конкурсов. Заявитель выбирает подходящий этап разработки и тематическое направление. Для «Старт-2» и «Бизнес-Старт» необходимо подтвердить софинансирование.',
            uses: 'Фонд поддерживает исследования, создание опытных образцов, развитие технологической компании и выход инновационного продукта на рынок.',
            documents:
              'В системе «Фонд-М» выберите конкурс и его очередь. Для «Старт-1» подготовьте заявление, проект технического задания, календарный план и направления расходов. Для «Старт-2» дополнительно нужны бизнес-план, финансовая отчётность, сведения о персонале и подтверждение прав на разработку. Формы даны в приложениях к положению каждой очереди.',
            stages,
            links: [
              { label: 'Региональный представитель фонда', url },
              { label: 'Условия, лимиты и статус конкурсов', url: calls },
              { label: 'Все программы фонда', url: programList },
              {
                label: 'Положения и документы программы «Старт»',
                url: programList + 'programma-start/',
              },
              { label: 'Студенческий стартап', url: programList + 'programma-studstartup/' },
              { label: 'АС «Фонд-М»', url: 'https://online.fasie.ru/' },
            ],
          },
        },
      ],
    }
  },
}

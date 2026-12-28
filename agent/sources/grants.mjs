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
    time && deadline
      ? deadline + 'T' + time[1].padStart(2, '0') + ':' + time[2] + ':00+03:00'
      : null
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

// References to the 2026 calls. Each document was read separately. Do not carry a
// checklist or a historical deadline over to a different notice or an open round.
const startDocs =
  'Заявление, проект технического задания, перечень расходов гранта и календарный план работ.'
const companyDocs =
  'Заявление, сведения о численности сотрудников, баланс, отчёт о финансовых результатах, бизнес-план, показатели проекта, план расходов и календарный план, письмо с подтверждением софинансирования.'
const developmentDocs = companyDocs + ' Приложите также проект технического задания.'
const rights = ' Нужны документы о правах на результаты интеллектуальной деятельности.'
const calls = {
  'старт-станкостроение': {
    release: 'start-st-4',
    pdf: 'Pol_S-st-4.pdf',
    purpose:
      'Разработка и проверка новых решений для станков, производственной робототехники и оснастки.',
    criteria: 'Команда от трёх человек.',
    docs: startDocs,
  },
  'развитие-станкостроение': {
    release: 'razvitie-st-4',
    pdf: 'Pol_R-st-4.pdf',
    purpose:
      'НИОКР для предприятий с опытом разработки и вывода на рынок наукоёмкой продукции для станкостроения.',
    criteria: 'Суммарная выручка за три года должна быть не меньше запрошенной суммы.',
    docs: developmentDocs,
  },
  'коммерциализация-станкостроение': {
    release: 'komm-st-2',
    pdf: 'Pol_Kom_St_2.pdf',
    purpose: 'Запуск или расширение производства новых образцов станкоинструментальной продукции.',
    criteria:
      'Компания старше двух лет. Выручка за 2023–2025 годы в сумме не ниже запрошенного гранта.',
    docs:
      companyDocs +
      rights +
      ' Подтвердите опыт производства машиностроительной продукции и укажите целевой показатель эффективности.',
  },
  'старт-пром': {
    release: 'start-prom-4',
    pdf: 'Pol_S-Prom-4.pdf',
    purpose: 'Исследования и опытные разработки для создания новой промышленной продукции.',
    criteria: 'В команде должно быть не менее трёх человек.',
    docs: startDocs,
  },
  'развитие-пром': {
    release: 'razvitie-prom-2',
    pdf: 'Pol_r-prom-2.pdf',
    purpose: 'Разработка промышленной продукции по приоритетным направлениям гражданских отраслей.',
    criteria: 'Выручка за три года в сумме не меньше запрашиваемого гранта.',
    docs: developmentDocs,
  },
  умник: {
    release: 'umnik-2026',
    pdf: 'UMNIK-2026.pdf',
    purpose: 'Исследование с перспективой создания коммерческого продукта, услуги или технологии.',
    criteria: 'Граждане России от 18 до 35 лет включительно на дату подачи заявки.',
    docs: 'Заполните заявку с описанием разработки и перспектив продаж, приложите техзадание и календарный план. Нужны заявление, декларация соответствия, согласие на обработку данных, копии страниц паспорта и подтверждение регистрации, презентация в PDF или PPTX. Формы приведены в приложениях 1, 4 и 5 к положению.',
  },
  'студенческий стартап': {
    release: 'studstartup-8',
    pdf: 'Pol_StS_8.pdf',
    purpose:
      'Создание технологического бизнеса по результатам собственной разработки. Восьмая очередь относится к 2027 году, заявки принимали в 2026 году.',
    criteria:
      'Фонд приглашал также иностранных студентов, аспирантов, ординаторов и весенних выпускников университетских акселераторов и тренингов.',
    docs: 'Электронная заявка, справки об обучении и согласии организации на участие и использовании интеллектуальной собственности, паспорт и подтверждение регистрации, согласие на обработку данных. Для иностранцев предусмотрены перевод паспорта и документы о пребывании. Условия для разных категорий участников приведены в пункте 2.5.1 положения.',
  },
  'старт-1': {
    release: 'start-1-2026',
    pdf: 'Pol_Start-1_2026.pdf',
    purpose:
      'Прикладное исследование и экспериментальная проверка технической идеи перед разработкой продукта.',
    criteria: 'В команде должно быть не менее трёх человек.',
    docs: startDocs,
  },
  'старт-2': {
    release: 'start-2-4',
    pdf: 'Pol_S-2_4.pdf',
    purpose:
      'Продолжение НИОКР после первого этапа «Старта», чтобы подготовить продукт к первым продажам.',
    criteria:
      'Первый этап завершён не более трёх лет назад. Нужны исключительные права на разработку или зарегистрированная заявка на такие права. Статус МТК можно подтвердить при подаче либо пройти проверку соответствия во время проекта.',
    docs: developmentDocs + ' Подтвердите права на разработку или подачу заявки на регистрацию.',
  },
  'бизнес-старт': {
    release: 'biznes-start-2026',
    pdf: 'Pol_BS_2026.pdf',
    purpose: 'Вывод на рынок инновационного продукта после завершения исследований и разработок.',
    fullEligibility:
      'Микро- или малое предприятие с собственным сайтом и без незавершённых грантов фонда. Выпускники программы «Старт» подтверждают продажи продукта проекта. Для компаний без такого договора выручка за 2023–2025 годы должна быть от суммы запрашиваемого гранта до 300 млн ₽ включительно. Фонд ограничил повторное участие после ряда программ по пункту 3.1.2 положения.',
    docs: companyDocs + rights,
  },
  'развитие-мтк': {
    release: 'razvitie-mtk',
    pdf: 'POl_R-MTK.pdf',
    purpose: 'НИОКР малых технологических компаний по созданию инновационной продукции.',
    docs: developmentDocs,
  },
  'старт-цт': {
    release: 'start-dt-2-2026',
    extension: 'start-dt-2-2026-prodlen',
    pdf: 'Положение Старт-ЦТ (очередь 2)_на сайт.pdf',
    purpose: 'Создание российских цифровых решений по приоритетным направлениям конкурса.',
    criteria: 'Команда от двух человек на дату подачи заявки.',
    docs:
      startDocs +
      ' Для организаций дополнительно предусмотрены сведения о численности работников и бухгалтерская отчётность.',
  },
  'развитие-цт': {
    release: 'razvitie-digitaltech-2',
    pdf: 'Pol_R-DT-2.pdf',
    purpose: 'Поддержка разработки российских цифровых продуктов и решений.',
    criteria:
      'Суммарная выручка за три года от суммы запрошенного гранта до 300 млн ₽. Среднесписочная численность за прошлый год от двух человек. Нужны сайт компании и права на разработку.',
    docs:
      developmentDocs +
      rights +
      ' Приложите подтверждения спроса на продукт. Для прежних получателей гранта проверьте дополнительные требования пункта 3.3.11 положения.',
  },
  'старт-ии': {
    release: 'start-ai-2-2026',
    extension: 'start-ai-2-2026-prodlen-2',
    pdf: 'Положение Старт-ИИ-1 (очередь 2)_на сайт.pdf',
    purpose: 'Разработка продукта, сервиса или решения с использованием искусственного интеллекта.',
    criteria: 'От двух до семи человек в команде при подаче заявки и в течение проекта.',
    docs: startDocs,
  },
  'развитие-ии': {
    release: 'razvitie-ai-3',
    extension: 'razvitie-ai-3-prodlen',
    pdf: 'Pol_r-ai-3.pdf',
    purpose: 'Разработка и развитие российских решений на базе искусственного интеллекта.',
    criteria:
      'Компания зарегистрирована не более семи лет назад. Выручка за три года от половины запрашиваемого гранта до 300 млн ₽. Среднесписочная численность за прошлый год от 2 до 20 человек. Есть ограничения по составу учредителей.',
    docs: developmentDocs + rights + ' Обоснуйте спрос на продукт документами.',
  },
  'старт-медизделия': {
    release: 'start-med-4',
    pdf: 'Pol_S-MED-4.pdf',
    purpose: 'Исследования и разработки новых медицинских изделий.',
    criteria: 'К моменту подачи заявки в команде должно быть не менее трёх человек.',
    docs: startDocs,
  },
  'развитие-нти': {
    release: 'razvitie-nti-11',
    extension: 'razvitie-nti-11-prodlen',
    pdf: 'Pol_rnti_11.pdf',
    purpose: 'НИОКР в рамках Национальной технологической инициативы.',
    criteria: 'Тема исследования должна соответствовать одному из направлений конкурса НТИ.',
    docs: developmentDocs,
  },
  'коммерциализация-био': {
    release: 'komm-bio',
    extension: 'komm-bio-prodlen',
    pdf: 'Pol_komm-bio.pdf',
    purpose: 'Организация производства и продвижение продуктов биоэкономики.',
    criteria: 'Выручка за 2023–2025 годы в сумме не менее половины запрашиваемого гранта.',
    docs: companyDocs + rights,
  },
  'развитие-био': {
    release: 'razvitie-bio',
    pdf: 'Pol_r-bio.pdf',
    purpose: 'НИОКР по разработке продуктов биоэкономики.',
    criteria: 'Выручка за 2023–2025 годы в сумме не менее половины запрашиваемого гранта.',
    docs: developmentDocs,
  },
}

function noticePage(html) {
  const $ = load(html)
  const article = $('.plane_text').first()
  article.find('del, s, strike, script, style').remove()
  article.find('br').replaceWith(' ')
  const published = dateParts(clean(article.find('.plane_date').text()).split(' ')[0])?.date
  const paragraphs = [
    ...new Set(
      article
        .find('p,li')
        .toArray()
        .map((el) => clean($(el).text())),
    ),
  ]
  return { $, article, published, paragraphs }
}

const announcementUrl = (slug) => new URL('/press/fund/' + slug + '/', url).href

async function addClosedRound(item, call, get) {
  const href = announcementUrl(call.release)
  const { $, article, published, paragraphs } = noticePage(await get(href))
  const extension = call.extension && announcementUrl(call.extension)
  const revised = extension && noticePage(await get(extension))
  const deadlineLine = (revised || { paragraphs }).paragraphs.find((line) =>
    /^(?:при[её]м заявок|заявки) на конкурс «.+?» .*до \d{1,2}:\d{2}\s*\(мск\)/iu.test(line),
  )
  const date = deadlineLine && intake(deadlineLine)
  const name = deadlineLine?.match(/«(.*?)»/u)?.[1]
  const key = name?.toLowerCase().replace(/-(?:2026|1)$/u, '')
  if (
    !published ||
    (extension && (!revised.published || revised.published < published)) ||
    !name ||
    (name.toLowerCase() !== item.key && key !== item.key) ||
    date?.status !== 'closed' ||
    !date.deadlineAt ||
    !date.deadline.startsWith('2026-') ||
    date.deadline < (revised?.published || published)
  )
    throw Error('Не удалось подтвердить срок или название очереди')

  const links = competitionLinks($, article)
  const regulation = links.find(
    ({ label, url: target }) =>
      /положени/iu.test(label) &&
      decodeURIComponent(new URL(target).pathname).endsWith('/' + call.pdf),
  )
  if (!regulation) throw Error('У конкурса изменилось положение')
  const amount = grantLimit(paragraphs.find((text) => /^размер гранта/iu.test(text)) || '')
  if (item.max && amount && amount !== item.max) throw Error('Изменился лимит гранта')
  const number = deadlineLine.match(/очередь\s+(\d+)/iu)?.[1]
  const round = '«' + name + '»' + (number ? ', очередь ' + number : '')
  const online =
    article.find('a[href="https://online.fasie.ru/"], a[href="https://online.fasie.ru"]').length ||
    item.key === 'студенческий стартап'
  const finance = paragraphs.find((line) => /^внебюджетное софинансирование/iu.test(line))
  const duration = paragraphs.find((line) => /^(?:плановый )?срок выполнения/iu.test(line))
  const conditions = [
    finance,
    duration,
    item.key === 'студенческий стартап' && 'Срок работ по договору — 12 месяцев.',
  ]
    .filter(Boolean)
    .map((line) => line[0].toUpperCase() + line.slice(1).replace(/;$/, '.'))
  const formatter = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    dateStyle: 'long',
    timeStyle: 'short',
  })
  const finalDate = formatter.format(Date.parse(date.deadlineAt))
  const files = links
    .filter((link) => link !== regulation && /\.pdf$|\.xlsx$/iu.test(link.url))
    .map((link) => (/слайд/iu.test(link.label) ? { ...link, label: 'Презентация конкурса' } : link))
  item.sourceUrl = href
  item.deadline = date.deadline
  item.deadlineAt = date.deadlineAt
  item.max ??= amount
  item.evidence = deadlineLine
  const details = item.details
  details.asOf = revised?.published || published
  details.overview = call.purpose + ' ' + round + '. Приём завершился ' + finalDate + ' мск.'
  details.terms = [
    'Условия завершившегося отбора 2026 года.',
    ...conditions,
    !finance &&
      labeledTerm(item.description, 'софинансирование') &&
      'Софинансирование — ' + labeledTerm(item.description, 'софинансирование'),
  ]
    .filter(Boolean)
    .join(' ')
  details.eligibility =
    call.fullEligibility ||
    [details.eligibility?.replace(/[. ]*$/u, '.'), call.criteria].filter(Boolean).join(' ')
  item.description = [details.overview, details.terms, details.eligibility].join(' ')
  details.documents = [
    online && 'Заявку подавали через АС «Фонд-М».',
    call.docs,
    'Полный перечень и формы для этого отбора приведены в положении конкурса.',
  ]
    .filter(Boolean)
    .join(' ')
  details.links = [
    { label: 'Объявление фонда · ' + round, url: href },
    ...(extension ? [{ label: 'Продление срока приёма', url: extension }] : []),
    { label: 'Положение и приложения · ' + round, url: regulation.url },
    ...(online ? [{ label: 'Личный кабинет АС «Фонд-М»', url: 'https://online.fasie.ru/' }] : []),
    ...files,
    ...details.links,
  ]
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
    const issues = []
    for (const item of items) {
      if (item.status !== 'closed' || item.deadline || !calls[item.key]) continue
      try {
        await addClosedRound(item, calls[item.key], get)
      } catch (error) {
        issues.push(item.title + ' · ' + error.message)
      }
    }
    return { items, issues }
  },
}

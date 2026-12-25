import { states, type Status } from './registry'
import { Icon, useCatalog, useSession } from './shared'
import './about.css'

const statusDescriptions: [Status, string][] = [
  ['open', 'Официальный источник подтверждает, что заявки принимаются.'],
  ['upcoming', 'Организатор объявил будущий набор. Проверьте дату начала.'],
  ['unknown', 'В доступных источниках нет подтверждения, что сейчас можно подать заявку.'],
  ['closed', 'Срок подачи истёк или организатор сообщил об окончании приёма.'],
  ['stale', 'Запись пропала из источника или давно не обновлялась. Уточните условия у организатора.'],
  ['archived', 'Запись отсутствовала в двух полных проверках источника подряд.'],
]

const steps = [
  {
    title: 'Выберите меру',
    description:
      'Укажите регион и вид поддержки в каталоге. Откройте карточку программы, чтобы проверить требования к заявителям.',
  },
  {
    title: 'Сверьте условия',
    description:
      'Проверьте сумму, сроки, допустимые расходы и документы в положении о текущем отборе. Ссылка на публикацию есть в карточке.',
  },
  {
    title: 'Подайте заявку организатору',
    description:
      'Если в карточке доступен черновик, сохраните материалы в личном кабинете. Для подачи воспользуйтесь способом, указанным организатором.',
  },
]

export function About() {
  const { programs, regions } = useCatalog()
  const { user } = useSession()
  const checked = regions.filter((region) => region.operatorsChecked > 0).length
  const reachable = regions.filter((region) => region.operatorsReachable > 0).length
  const officialDetails = programs.filter(
    (program) => program.details && program.status !== 'archived',
  ).length

  return (
    <main className="container about-page">
      <header className="about-intro">
        <h1>Как работает Grantbrain</h1>
        <p>
          Grantbrain — каталог мер поддержки бизнеса в России. Здесь можно искать гранты, субсидии,
          льготные займы и акселераторы по региону и виду поддержки.
        </p>
        <a href="/catalog" className="primary">
          Открыть каталог <Icon name="arrow_forward" size={19} />
        </a>
      </header>

      <section className="about-section" aria-labelledby="about-sources-heading">
        <h2 id="about-sources-heading">Откуда берутся сведения</h2>
        <div className="about-sources">
          <article>
            <strong className="about-label">Официальные публикации</strong>
            <p>
              Grantbrain проверяет сайты фондов, ведомств и региональных операторов. Если в публикации
              найдены сумма, условия, сроки или документы, они появляются в карточке со ссылкой на
              источник. Перечень сайтов операторов берётся из реестра Корпорации МСП.
            </p>
            <a href="https://corpmsp.ru/support/organisations/reestroip/">Реестр Корпорации МСП</a>
          </article>
          <article>
            <strong className="about-label">Справочный индекс</strong>
            <p>
              «Стыковка» публикует справочный индекс мер из Государственной информационной системы
              промышленности (ГИСП). Запись из индекса помогает найти программу. Для подтверждения
              сроков и условий нужна опубликованная карточка ГИСП или информация организатора.
            </p>
            <a href="https://gisp.gov.ru/nmp/">Навигатор мер поддержки ГИСП</a>
          </article>
        </div>
        <p className="about-note">
          Дата проверки в карточке показывает, когда Grantbrain обращался к источнику. Срок подачи
          и дата публикации указываются отдельно, если известны.
        </p>
      </section>

      <section className="about-section" aria-labelledby="about-status-heading">
        <h3 id="about-status-heading">Как читать статус приёма</h3>
        <dl className="about-statuses">
          {statusDescriptions.map(([status, description]) => (
            <div key={status}>
              <dt data-status={status}>{states[status]}</dt>
              <dd>{description}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="about-section" aria-labelledby="about-regions-heading">
        <strong className="about-title" id="about-regions-heading">Какие регионы проверяются</strong>
        <p>
          В каталоге есть федеральные и региональные программы. Сбор идёт по всем регионам России.
          Если страница недоступна или организатор ещё не опубликовал условия, сведения в каталоге
          могут быть неполными.
        </p>
        {regions.length > 0 && (
          <dl className="about-regions">
            <div>
              <dt>Регионов, где проверялись сайты операторов</dt>
              <dd>
                {checked} из {regions.length}
              </dd>
            </div>
            <div>
              <dt>Регионов, где ответил хотя бы один сайт оператора</dt>
              <dd>{reachable}</dd>
            </div>
            <div>
              <dt>Карточек с расширенными сведениями из официальных источников</dt>
              <dd>{officialDetails.toLocaleString('ru-RU')}</dd>
            </div>
          </dl>
        )}
        {user?.admin && (
          <a className="about-link" href="/#/sources">
            Посмотреть источники и даты проверок <Icon name="arrow_forward" size={18} />
          </a>
        )}
      </section>

      <section className="about-section" aria-labelledby="about-apply-heading">
        <strong className="about-title" id="about-apply-heading">Как подать заявку на поддержку</strong>
        <ol className="about-steps">
          {steps.map((step) => (
            <li key={step.title}>
              <strong className="about-label">{step.title}</strong>
              <p>{step.description}</p>
            </li>
          ))}
        </ol>
        <p className="about-note">
          Организатор определяет правила отбора и принимает решение о поддержке. Используйте
          опубликованные им документы при подготовке заявки.
        </p>
      </section>
    </main>
  )
}

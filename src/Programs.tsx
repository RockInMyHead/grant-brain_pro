import { Artwork, Icon, type Program } from './shared'
import { listedStatuses } from './Catalog'
import './programs.css'

const dateInMoscow = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Europe/Moscow',
})
const clockInMoscow = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Moscow',
})

function DateLabel({ value, time = false }: { value: string; time?: boolean }) {
  const date = new Date(value)
  return (
    <time dateTime={value}>
      {dateInMoscow.format(date)}
      {time && ' · ' + clockInMoscow.format(date) + ' мск'}
    </time>
  )
}

function ProgramCover({ program }: { program: Program }) {
  const size = program.title.length > 115 ? 'long' : program.title.length > 44 ? 'medium' : 'short'
  return (
    <div className="program-cover" data-art={program.index} data-length={size}>
      <div className="program-illustration">
        <Artwork index={program.index} compact />
      </div>
      <div className="program-overview">
        <div className="program-tags">
          <span>{program.type}</span>
          {program.region && (
            <span>
              <Icon name="location_on" size={19} />
              {program.region}
            </span>
          )}
        </div>
        <h1>{program.title}</h1>
        {program.amount && <p>{program.amount}</p>}
      </div>
    </div>
  )
}

function ProgramSource({ program }: { program: Program }) {
  const { description, evidence, sourceName, secondary, asOf, checked, details, indexSummary } = program
  const rubles = new Intl.NumberFormat('ru-RU', {
    style: 'currency',
    currency: 'RUB',
    maximumFractionDigits: 0,
  })
  const showQuote =
    evidence &&
    !program.title.startsWith(evidence) &&
    !description?.includes(evidence) &&
    !details?.overview?.includes(evidence) &&
    !program.period?.includes(evidence) &&
    !indexSummary?.includes(evidence)
  return (
    <section className="program-panel program-conditions" data-program={program.id}>
      <h2>О программе</h2>
      {details?.overview && <p>{details.overview}</p>}
      {details?.operator ? (
        <p>Оператор — {details.operator}</p>
      ) : (
        description && description !== program.title && description !== details?.overview && <p>{description}</p>
      )}
      {!!details?.stages.length && (
        <div className="program-facts">
          <strong className="program-label">Финансирование по этапам</strong>
          {details.asOf && (
            <p>
              Лимиты из публикации от <DateLabel value={details.asOf} />. Условия следующего набора
              уточняйте у фонда.
            </p>
          )}
          <dl>
            {details.stages.map((stage) => (
              <div key={stage.name}>
                <dt>{stage.name}</dt>
                {stage.amount !== null && <dd>До {rubles.format(stage.amount)}</dd>}
                {stage.description && <dd>{stage.description}</dd>}
              </div>
            ))}
          </dl>
        </div>
      )}
      {details?.eligibility && (
        <div className="program-facts">
          <strong className="program-label">Кто может подать заявку</strong>
          <p>{details.eligibility}</p>
        </div>
      )}
      {details?.terms && (
        <div className="program-facts">
          <strong className="program-label">Условия финансирования</strong>
          <p>{details.terms}</p>
        </div>
      )}
      {details?.uses && (
        <div className="program-facts">
          <strong className="program-label">На что можно получить поддержку</strong>
          <p>{details.uses}</p>
        </div>
      )}
      {details?.documents && (
        <div className="program-facts">
          <strong className="program-label">Какие документы нужны</strong>
          <p>{details.documents}</p>
        </div>
      )}
      {details && (
        <div className="program-facts">
          <h3>Подача и условия</h3>
          <ul className="program-document-links">
            <li>
              <a className="program-link" href={details.url} target="_blank" rel="noopener noreferrer">
                {details.source === 'gisp-official'
                  ? 'Открыть официальную карточку ГИСП'
                  : 'Открыть страницу организатора'}{' '}
                <Icon name="arrow_forward" size={18} />
              </a>
            </li>
            {details.links
              .filter(({ url }) => url !== details.url)
              .map(({ label, url }) => (
                <li key={url}>
                  <a className="program-link" href={url} target="_blank" rel="noopener noreferrer">
                    {label} <Icon name="arrow_forward" size={18} />
                  </a>
                </li>
              ))}
          </ul>
        </div>
      )}
      {indexSummary && (!details || !details.stages.length) && (
        <div className="program-facts">
          <strong className="program-label">Что указано в индексе</strong>
          <p>{indexSummary}</p>
        </div>
      )}
      {showQuote && (
        <blockquote cite={secondary ? program.sourceUrl : program.url}>{evidence}</blockquote>
      )}
      {secondary && !details ? (
        <p>
          Сведения взяты из вторичного источника. Grantbrain не проверял условия в первоисточнике.
          Уточните там сроки, требования к участникам и порядок подачи.
        </p>
      ) : (
        !details && <p>Сверьте условия участия и список документов на странице программы.</p>
      )}
      {!details && <h3 className="program-links-title">Источники и условия подачи</h3>}
      {(!details || details.url !== program.url) && (
        <a className="program-link" href={program.url} target="_blank" rel="noopener noreferrer">
          {program.secondary ? 'Карточка в ГИСП' : 'Открыть первоисточник'}{' '}
          <Icon name="arrow_forward" size={20} />
        </a>
      )}
      <div className="program-source">
        <div className="program-source-icon">
          <Icon name="description" size={23} />
        </div>
        <div>
          <strong className="program-label">
            {secondary ? (
              <a
                className="program-link"
                href={program.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {sourceName} <Icon name="arrow_forward" size={19} />
              </a>
            ) : (
              sourceName
            )}
          </strong>
          <p>
            {secondary ? 'Автоматическая проверка индекса' : 'Автоматическая проверка первоисточника'}
          </p>
          <p>
            <DateLabel value={checked} time />
          </p>
          {asOf && (
            <p>
              Данные на <DateLabel value={asOf} />
            </p>
          )}
        </div>
      </div>
      <a className="program-link" href="/journal/pravila-otbora">Как проверить условия отбора</a>
    </section>
  )
}

function intakeDate(program: Program) {
  // Some sources repeat a closed status in the period field without giving dates.
  if (program.status === 'closed' && !program.deadline && !/\d/.test(program.period ?? '')) return ''
  return program.dateLabel
}

export function ProgramDetail({ program }: { program: Program }) {
  const source = program.details?.url ?? program.official?.url ?? program.url
  const date = intakeDate(program)
  return (
    <main className="container program-detail">
      <a href="/catalog" className="program-back">
        <Icon name="arrow_back" size={20} />
        Каталог программ
      </a>
      <div className="program-layout program-view">
        <ProgramCover program={program} />
        <aside className="program-panel program-deadline" aria-label="Приём заявок">
          <p className="program-accepting" data-state={program.status}>
            {program.statusText}
          </p>
          {date && (
            <p className={'program-date' + (date.length > 45 ? ' program-window' : '')}>
              {program.deadline ? <time dateTime={program.deadlineAt || program.deadline}>{date}</time> : date}
            </p>
          )}
          {program.period && program.period !== program.dateLabel && (
            <p className="program-period">{program.period}</p>
          )}
          <dl>
            {!program.amount && (
              <div>
                <dt>Финансирование</dt>
                <dd>{program.details?.stages.some(stage => stage.amount !== null) ? 'По этапам' : 'Сумма не указана'}</dd>
              </div>
            )}
            {program.start && (
              <div>
                <dt>Начало приёма</dt>
                <dd>
                  <DateLabel value={program.start} />
                </dd>
              </div>
            )}
            {program.deadlineAt && (
              <div>
                <dt>Время окончания</dt>
                <dd>
                  <time dateTime={program.deadlineAt}>
                    {clockInMoscow.format(new Date(program.deadlineAt))} мск
                  </time>
                </dd>
              </div>
            )}
            {program.official && (
              <div>
                <dt>Сверка карточки</dt>
                <dd>
                  <a href={program.official.url} target="_blank" rel="noopener noreferrer">
                    Официальный источник ↗
                  </a>
                </dd>
              </div>
            )}
            <div>
              <dt>Источник</dt>
              <dd>{program.sourceName}</dd>
            </div>
            <div>
              <dt>Проверка</dt>
              <dd>
                {program.details
                  ? 'Есть сведения от организатора'
                  : program.secondary
                    ? 'По индексу'
                    : 'По первоисточнику'}
              </dd>
            </div>
          </dl>
          {listedStatuses.includes(program.status) ? (
            <a className="primary" href={source} target="_blank" rel="noopener noreferrer">
              Открыть условия
              <Icon name="arrow_forward" size={22} />
            </a>
          ) : (
            <a className="secondary" href="/catalog">
              Другие программы <Icon name="arrow_forward" size={22} />
            </a>
          )}
        </aside>
        <ProgramSource program={program} />
      </div>
    </main>
  )
}

import { useState } from 'react'
import { Artwork, Icon, sky, useCatalog, useSession, type Application, type Program } from './shared'
import { canStart, intakeDate } from './Apply'
import './programs.css'
export { Apply } from './Apply'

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
  const { description, evidence, sourceName, secondary, asOf, checked } = program
  const showQuote =
    evidence &&
    !program.title.startsWith(evidence) &&
    !description?.includes(evidence) &&
    !program.period?.includes(evidence)
  return (
    <section className="program-panel program-conditions" data-program={program.id}>
      <h2>О программе</h2>
      {description && description !== program.title && <p>{description}</p>}
      {showQuote && (
        <blockquote cite={secondary ? program.sourceUrl : program.url}>{evidence}</blockquote>
      )}
      {secondary ? (
        <p>
          Сведения взяты из вторичного источника. Grantbrain не проверял условия в первоисточнике.
          Уточните там сроки, требования к участникам и порядок подачи.
        </p>
      ) : (
        <p>Сверьте условия участия и список документов на странице программы.</p>
      )}
      <a className="program-link" href={program.url} target="_blank" rel="noopener noreferrer">
        Открыть первоисточник <Icon name="arrow_forward" size={20} />
      </a>
      <div className="program-source">
        <div className="program-source-icon">
          <Icon name="description" size={23} />
        </div>
        <div>
          <h3>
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
          </h3>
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
    </section>
  )
}

export function ProgramDetail({ program }: { program: Program }) {
  const { applications } = useSession()
  const application = applications.find((item) => item.programId === program.id)
  const date = intakeDate(program)
  return (
    <main className="container program-detail">
      <a href="#/catalog" className="program-back">
        <Icon name="arrow_back" size={20} />
        Каталог программ
      </a>
      <div className="program-layout program-view">
        <ProgramCover program={program} />
        <aside className="program-panel program-deadline" aria-label="Приём заявок">
          <p className="program-accepting" data-state={program.status}>
            {program.statusText}
          </p>
          {date && <h2 className={date.length > 45 ? 'program-window' : undefined}>{date}</h2>}
          {program.period && program.period !== program.dateLabel && (
            <p className="program-period">{program.period}</p>
          )}
          <dl>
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
            <div>
              <dt>Источник</dt>
              <dd>{program.sourceName}</dd>
            </div>
            <div>
              <dt>Проверка</dt>
              <dd>{program.secondary ? 'По индексу' : 'По первоисточнику'}</dd>
            </div>
          </dl>
          {application || canStart(program) ? (
            <>
              <a className="primary" href={'#/apply/' + program.id}>
                {application ? actionLabel(application) : 'Создать черновик'}
                <Icon name="arrow_forward" size={22} />
              </a>
              <p className="program-disclaimer">
                Заявка хранится в Grantbrain. Подать её организатору нужно самостоятельно.
              </p>
            </>
          ) : (
            <a className="secondary" href="#/catalog">
              Другие программы <Icon name="arrow_forward" size={22} />
            </a>
          )}
        </aside>
        <ProgramSource program={program} />
      </div>
    </main>
  )
}

function actionLabel(application: Application) {
  return application.status === 'draft' ? 'Продолжить заполнение' : 'Открыть заявку'
}

const filters = [
  { id: 'all', name: 'Все заявки' },
  { id: 'draft', name: 'Черновики' },
  { id: 'review', name: 'Готовые' },
]

function ApplicationCard({ item, program }: { item: Application; program?: Program }) {
  const link = '#/apply/' + item.programId
  const draft = item.status === 'draft'
  return (
    <article className="program-panel application-card">
      <div className="application-art">
        {program ? <Artwork compact index={program.index} /> : <Icon name="assignment" size={35} />}
      </div>
      <div className="application-body">
        <div className="application-status">
          <span data-status={item.status}>{draft ? 'Черновик' : 'Готова'}</span>№{' '}
          {String(item.id).padStart(4, '0')}
        </div>
        <h2>{program ? <a href={link}>{item.title}</a> : item.title}</h2>
        <p>
          {program ? (
            <a className="application-program" href={'#/program/' + program.id}>
              {program.title}
            </a>
          ) : (
            'Программа недоступна'
          )}
        </p>
        <p className="application-amount">
          {item.amount > 0 ? item.amount.toLocaleString('ru-RU') + ' ₽' : 'Сумма не указана'}
          {program && ' · ' + program.statusText}
        </p>
        <div className="application-action">
          <span>
            <Icon name="calendar_month" size={19} />
            <DateLabel value={item.updatedAt} />
          </span>
          {program && (
            <a className="secondary" href={link}>
              {actionLabel(item)} <Icon name="arrow_forward" size={20} />
            </a>
          )}
        </div>
      </div>
    </article>
  )
}

export function Applications() {
  const [filter, setFilter] = useState('all')
  const { applications } = useSession()
  const { programs } = useCatalog()
  const filtered = (id: string) => applications.filter((item) => id === 'all' || item.status === id)
  const visible = filtered(filter)
  return (
    <main className="container applications">
      <div className="applications-header">
        <h1>Мои заявки</h1>
        <a href="#/catalog" className="primary">
          Найти программу <Icon name="arrow_forward" size={21} />
        </a>
      </div>
      <div className="applications-filters" role="group" aria-label="Статус заявки">
        {filters.map(({ id, name }) => (
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
            {name} <span>{filtered(id).length}</span>
          </button>
        ))}
      </div>
      <div className="applications-layout">
        <div className="applications-list" aria-live="polite">
          {visible.map((item) => (
            <ApplicationCard
              key={item.id}
              item={item}
              program={programs.find((p) => p.id === item.programId)}
            />
          ))}
          {!visible.length && (
            <div className="program-panel applications-empty">
              <span>
                <Icon name="assignment" size={34} />
              </span>
              <h2>
                {filter === 'all'
                  ? 'У вас пока нет заявок'
                  : filter === 'draft'
                    ? 'Нет черновиков'
                    : 'Нет готовых заявок'}
              </h2>
              {applications.length ? (
                <button className="secondary" type="button" onClick={() => setFilter('all')}>
                  Показать все заявки
                </button>
              ) : (
                <p>
                  Откройте программу в каталоге и нажмите «Создать черновик». Вы сможете вернуться к
                  нему позже.
                </p>
              )}
            </div>
          )}
        </div>
        <aside className="program-panel application-guide">
          <img className="application-sky" src={sky} alt="" />
          <span>
            <Icon name="description" size={31} />
          </span>
          <h2>Как подать заявку</h2>
          <p>
            Здесь вы готовите описание проекта и сохраняете бюджет. Даже готовая заявка остаётся в
            Grantbrain.
          </p>
          <p>
            Для подачи откройте программу, перейдите по ссылке на первоисточник и следуйте инструкциям
            организатора.
          </p>
        </aside>
      </div>
    </main>
  )
}

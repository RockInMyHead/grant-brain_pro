import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon, useSession } from './shared'
import './search-analysis.css'

const fields = {
  source: 'Первоисточник', date: 'Дата проверки', amount: 'Сумма',
  deadline: 'Срок подачи', eligibility: 'Требования', documents: 'Документы',
}
type Field = keyof typeof fields
const fieldIds = Object.keys(fields) as Field[]
const exclusions = {
  details: ['Недостаточно официальных данных', 'Добавьте подтверждённые условия или документы организатора. Записи из справочного индекса сами по себе не дают оснований для публикации в поиске.'],
  inactive: ['Приём завершён или данные устарели', 'Проверьте, есть ли новый набор. Закрытые, устаревшие и архивные программы исключаются автоматически.'],
  small: ['Мало программ в разделе', 'В этом разделе нет программ или их меньше трёх. Настройки обновятся при пополнении каталога.'],
  preview: ['Режим предпросмотра', 'На этом сервере не задан PUBLIC_ORIGIN.'],
  technical: ['Техническое ограничение', 'Сверьте ответ сервера и правила для роботов в диагностике.'],
}
type Exclusion = keyof typeof exclusions
const exclusionIds = Object.keys(exclusions) as Exclusion[]
const kinds = { article: 'Статья', program: 'Карточка', catalog: 'Каталог', info: 'Раздел' }
type Entry = {
  path: string
  title: string
  description: string
  canonical?: string
  headings: number[]
  indexable: boolean
  excluded?: Exclusion
  inSitemap: boolean
  kind: keyof typeof kinds
  issues: string[]
  facts?: Field[]
}
type Check = {
  id: string
  label: string
  group: 'seo' | 'geo'
  advice: string
  severity: 'error' | 'warning'
  tested: number
  failed: number
}
type Report = {
  at: string
  pages: Entry[]
  checks: Check[]
  site: { label: string; ok: boolean; detail: string }[]
}
type State = {
  progress: { startedAt: string; done: number; total: number } | null
  error: string | null
}
export type Traffic = {
  days: number
  since: string
  total: number
  visitors: number
  innLookups: number
  sources: { name: string; group: 'search' | 'ai'; count: number }[]
}
type History = { at: string; total: number; indexable: number; affected: number; sources: number }[]
type ResponseData = State & {
  origin: string | null
  report: Report | null
  history: History
  traffic: Traffic
}

const api = '/api/admin/seo'
const number = new Intl.NumberFormat('ru-RU').format
const stamp = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow',
})
const share = (count: number, total: number) => total ? count / total * 100 : 0
const percent = (count: number, total: number) => total
  ? share(count, total).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + '%' : '—'
const shortDate = (iso: string) => stamp.format(new Date(iso))
const displayPath = (path: string) => decodeURI(path.replaceAll('+', ' '))

function useAudit() {
  const { user } = useSession()
  const id = user?.id
  const [data, setData] = useState<ResponseData>()
  const [busy, setBusy] = useState(true)
  const [problem, setProblem] = useState('')
  const [command, setCommand] = useState({ start: false })
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const controller = new AbortController()
    const { signal } = controller
    const request = async <T,>(suffix = '', auto?: boolean): Promise<T> => {
      const response = await fetch(api + suffix, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        cache: 'no-store',
        ...(auto === undefined ? {} : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Grantbrain': '1', 'X-Account-Id': String(id) },
          body: JSON.stringify({ auto }),
        }),
      })
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) setData(undefined)
        const message = await response.json().catch(() => ({}))
        throw new Error(message.error || 'Не удалось получить отчёт.')
      }
      return response.json()
    }
    async function update(action: 'read' | 'start' | 'poll') {
      try {
        let state: State
        if (action === 'read') {
          const page = await request<ResponseData>()
          if (signal.aborted) return
          setData(page)
          state = page
          if (!page.progress && !page.error && (!page.report || Date.now() - Date.parse(page.report.at) >= 86400000)) {
            state = await request<State>('', true)
          }
        } else {
          state = action === 'start' ? await request<State>('', false) : await request<State>('?progress=1')
        }
        if (signal.aborted) return
        if (state.progress) {
          setData(previous => previous && { ...previous, ...state })
          timer = setTimeout(() => void update('poll'), 1000)
        } else {
          if (action !== 'read') {
            const page = await request<ResponseData>()
            if (signal.aborted) return
            setData(page)
          }
          setProblem(state.error ?? '')
          setBusy(false)
        }
      } catch (error) {
        if (signal.aborted) return
        setProblem(error instanceof Error && error.name === 'Error' ? error.message : 'Проверьте соединение и повторите попытку.')
        setBusy(false)
      }
    }
    setBusy(true)
    setProblem('')
    void update(command.start ? 'start' : 'read')
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [id, command])
  return { data, busy, problem, start: () => setCommand({ start: !!data }) }
}

function TrafficPanel({ traffic }: { traffic: Traffic }) {
  const totals = (group: string) => traffic.sources.reduce((sum, row) => sum + (row.group === group ? row.count : 0), 0)
  return (
    <section className="admin-panel seo-traffic" aria-label="Переходы из поиска и ИИ">
      <header><div>
        <strong className="admin-panel-title">Переходы на сайт</strong>
        <p>За {traffic.days} дней · учёт с {shortDate(traffic.since)} мск</p>
      </div></header>
      <dl className="seo-traffic-totals">
        <div><dt>Пользователи на сайте</dt><dd>{number(traffic.total)}</dd></div>
        <div><dt>Уникальные за день</dt><dd>{number(traffic.visitors)}</dd></div>
        <div><dt>Вводы ИНН</dt><dd>{number(traffic.innLookups)}</dd></div>
        <div><dt>Поисковые системы</dt><dd>{number(totals('search'))}</dd></div>
        <div><dt>ИИ-сервисы</dt><dd>{number(totals('ai'))}</dd></div>
      </dl>
      {traffic.sources.length > 0 ? <ul>
        {traffic.sources.map(s => <li key={s.name} data-group={s.group}>
          <span>{s.name}</span>
          <span className="seo-line"><i style={{ width: share(s.count, traffic.sources[0].count) + '%' }} /></span>
          <b>{number(s.count)}</b>
        </li>)}
      </ul> : <p className="seo-no-traffic">Пока нет переходов с распознанным источником.</p>}
      <p className="seo-note">Учитываем открытия публичных страниц браузерами, без поисковых роботов, предзагрузки и фоновых запросов. Источники перехода считаем, когда браузер передал реферер.</p>
    </section>
  )
}

type Filter = (value: string) => void

function Coverage({ report, filter }: { report: Report; filter: Filter }) {
  const total = report.pages.length
  const allowed = report.pages.filter(p => p.indexable).length
  const map = report.pages.filter(p => p.inSitemap).length
  const affected = report.pages.filter(p => p.issues.length).length
  const excluded = exclusionIds.map(id => ({ id, count: report.pages.filter(p => p.excluded === id).length }))
    .filter(row => row.count).sort((a, b) => b.count - a.count)
  return (
    <section className="admin-panel seo-coverage" aria-label="Индексация">
      <header><strong className="admin-panel-title">Индексация</strong>
        <button className="seo-total" onClick={() => filter('all')}>Проверено {number(total)} <Icon name="arrow_forward" size={16} /></button>
      </header>
      <div className="seo-coverage-body">
        <div className="seo-wheel" style={{background: `conic-gradient(#78eed2 ${share(allowed, total)}%, #42578e 0)`}}>
          <strong>{percent(allowed, total)}</strong><span>открыто</span>
        </div>
        <div className="seo-key">
          <button onClick={() => filter('allowed')}><i />Открыто<b>{number(allowed)}</b></button>
          <button onClick={() => filter('closed')}><i />Закрыто<b>{number(total - allowed)}</b></button>
          <button onClick={() => filter('map')}>В Sitemap<b>{number(map)}</b></button>
          <button onClick={() => filter('issues')}>С замечаниями<b>{number(affected)}</b></button>
        </div>
      </div>
      <div className="seo-coverage-note">
        {excluded.length > 0 && <details>
          <summary>Почему закрыты страницы?</summary>
          {excluded.map(({ id, count }) => <button key={id} onClick={() => filter('reason:' + id)}>
            <span>{exclusions[id][0]}</span><b>{number(count)}</b>
          </button>)}
        </details>}
        <p>Учитываем разрешение на индексацию. Попадание в выдачу проверяется отдельно в сервисах поисковых систем.</p>
      </div>
    </section>
  )
}

function Completeness({ pages, filter }: { pages: Entry[]; filter: Filter }) {
  const [onlyOpen, setOnlyOpen] = useState(false)
  const programs = pages.filter(p => p.kind === 'program' && (!onlyOpen || p.indexable))
  return (
    <section className="admin-panel seo-complete" aria-label="Полнота данных">
      <header>
        <div><strong className="admin-panel-title">Полнота карточек</strong>
          <p>GEO · проверено {number(programs.length)}</p>
        </div>
        <div className="admin-period" role="group" aria-label="Какие карточки учитывать">
          <button aria-pressed={!onlyOpen} onClick={() => setOnlyOpen(false)}>Все</button>
          <button aria-pressed={onlyOpen} onClick={() => setOnlyOpen(true)}>Открытые</button>
        </div>
      </header>
      {programs.length ? <>
        <div className="seo-bars">
          {fieldIds.map(key => {
            const count = programs.filter(p => p.facts?.includes(key)).length
            return <button key={key} onClick={() => filter((onlyOpen ? 'openGap:' : 'gap:') + key)}
              title={'Показать карточки без данных · ' + number(programs.length - count)}>
              <span>{fields[key]}</span>
              <span className="seo-line"><i style={{ width: share(count, programs.length) + '%' }} /></span>
              <span>{number(count)}</span><b>{percent(count, programs.length)}</b>
            </button>
          })}
        </div>
        <p className="seo-note">Нажмите на строку, чтобы найти карточки с пропусками. Некоторые программы не предусматривают финансирование или единый срок подачи.</p>
      </> : <p className="admin-placeholder">В этой группе пока нет карточек.</p>}
    </section>
  )
}

function CheckList({ report, filter }: { report: Report; filter: Filter }) {
  const errors = report.checks.filter(item => item.failed > 0)
  const siteIssues = report.site.filter(item => !item.ok)
  return (
    <section className="admin-panel seo-checks" aria-label="Диагностика">
      <header>
        <div><strong className="admin-panel-title">Диагностика SEO и GEO</strong>
          <p>Правила обхода, HTML и структурированные данные</p>
        </div>
      </header>
      {siteIssues.map(item => <p key={item.label} className="seo-advice"><strong>{item.label}</strong> {item.detail}</p>)}
      {!!errors.length && <div className="seo-advice-list">
        {errors.map(item => <div key={item.id} className="seo-advice">
          <button onClick={() => filter('check:' + item.id)}>{item.label} · {number(item.failed)} <Icon name="arrow_forward" size={16} /></button>
          <p>{item.advice}</p>
        </div>)}
      </div>}
      {!errors.length && !siteIssues.length && <p className="seo-good">
        <Icon name="verified" size={20} />Ошибок разметки и правил обхода не обнаружено.
      </p>}
      <details>
        <summary>Настройки сайта <b>{report.site.filter(s => s.ok).length} из {report.site.length}</b></summary>
        {report.site.map(s => <p className="seo-site-row" key={s.label}><strong>{s.label}</strong> {s.detail}</p>)}
      </details>
      {(['seo', 'geo'] as const).map(group => {
        const checks = report.checks.filter(item => item.group === group)
        const tested = checks.filter(item => item.tested)
        return <details key={group}>
          <summary>{group === 'seo' ? 'SEO · разметка и индексация' : 'GEO · данные для ИИ'}
            <b>{tested.length ? tested.filter(item => !item.failed).length + ' из ' + tested.length : 'Нет данных'}</b>
          </summary>
          <ul>
            {checks.map(item => <li key={item.id}>
              <span>{item.label}</span>
              {item.failed ? <button onClick={() => filter('check:' + item.id)}>{number(item.failed)} с замечаниями</button>
                : <span>{item.tested ? number(item.tested) + ' без ошибок' : 'Не применимо'}</span>}
            </li>)}
          </ul>
        </details>
      })}
    </section>
  )
}

function HistoryPanel({ history }: { history: History }) {
  if (history.length < 2) return null
  const delta = history[0].affected - history[1].affected
  return <details className="admin-panel seo-history">
    <summary>История проверок <b>{delta ? 'Изменение числа страниц с замечаниями ' + (delta > 0 ? '+' : '') + number(delta) : 'Без изменений по замечаниям'}</b></summary>
    <div className="seo-history-grid">
      <strong>Проверка, мск</strong><strong>Страниц</strong><strong>Открыто</strong><strong>С замечаниями</strong><strong>С источником</strong>
      {history.map(entry => <div key={entry.at}>
        <time dateTime={entry.at}>{shortDate(entry.at)}</time>
        {[entry.total, entry.indexable, entry.affected, entry.sources].map((count, i) => <span key={i}>{number(count)}</span>)}
      </div>)}
    </div>
  </details>
}

function exportRows(entries: Entry[], checks: Check[], date: string) {
  // Quote all fields and prevent spreadsheet formula interpretation of registry text.
  function cell(value: string) {
    const safe = /^[\s\uFEFF]*[=+@-]/u.test(value) ? "'" + value : value
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  const rows = [
    ['Путь', 'Тип', 'Title', 'Description', 'Canonical', 'H1', 'H2', 'H3', 'Индексация', 'Причина исключения', 'Sitemap', 'Замечания', ...Object.values(fields)],
    ...entries.map(p => [
      p.path, kinds[p.kind], p.title, p.description, p.canonical ?? '', ...p.headings.map(String),
      p.indexable ? 'Открыто' : 'Закрыто', p.excluded ? exclusions[p.excluded][0] : '', p.inSitemap ? 'Да' : 'Нет',
      checks.filter(item => p.issues.includes(item.id)).map(item => item.label).join(', '),
      ...fieldIds.map(id => p.facts ? (p.facts.includes(id) ? 'Да' : 'Нет') : ''),
    ]),
  ]
  const csv = rows.map(row => row.map(cell).join(';')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'grantbrain-seo-geo-' + date.slice(0, 10) + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function matches(p: Entry, scope: string) {
  switch (scope) {
    case 'all': return true
    case 'allowed': return p.indexable
    case 'closed': return !p.indexable
    case 'map': return p.inSitemap
    case 'issues': return !!p.issues.length
  }
  const [prefix, id] = scope.split(':')
  if (prefix === 'reason') return p.excluded === id
  if (prefix === 'check') return p.issues.includes(id)
  return p.kind === 'program' && (prefix !== 'openGap' || p.indexable) && !p.facts?.includes(id as Field)
}

function PageRow({ page, checks }: { page: Entry; checks: Check[] }) {
  const [open, setOpen] = useState(false)
  const issues = checks.filter(check => page.issues.includes(check.id))
  return (
    <li data-seo-path={page.path}>
      <div className="seo-row">
        <div>
          <a className="seo-page-link" href={page.path} target="_blank" rel="noopener noreferrer">
            {page.title.replace(/ \| Grantbrain$/, '')} <Icon name="arrow_forward" size={15} />
          </a>
          <span className="seo-url">{displayPath(page.path)}</span>
        </div>
        <span className="seo-kind">{kinds[page.kind]}</span>
        <span className="seo-flag" data-ok={page.indexable}>{page.indexable ? 'Открыто' : 'Закрыто'}</span>
        <span className="seo-data">{page.facts ? page.facts.length + ' из ' + fieldIds.length : '—'}</span>
        <button className="seo-expand" aria-expanded={open} data-issues={issues.length > 0}
          aria-label={(open ? 'Скрыть детали — ' : 'Показать детали — ') + page.title} onClick={() => setOpen(!open)}>
          {issues.length ? 'Замечания · ' + issues.length : 'Подробнее'}
          <Icon name={open ? 'keyboard_arrow_up' : 'keyboard_arrow_down'} size={17} />
        </button>
      </div>
      {open && <div className="seo-details">
        {issues.map(item => <p key={item.id} className="seo-advice"><strong>{item.label}</strong> {item.advice}</p>)}
        <dl>
          {page.excluded && <div><dt>Почему закрыта</dt><dd><strong>{exclusions[page.excluded][0]}. </strong>{exclusions[page.excluded][1]}</dd></div>}
          <div><dt>Title</dt><dd>{page.title}</dd></div>
          <div><dt>Description</dt><dd>{page.description || 'Отсутствует'}</dd></div>
          <div><dt>Canonical</dt><dd>{page.canonical || 'Не указан'}</dd></div>
          <div><dt>Заголовки</dt><dd>{page.headings.map((count, i) => 'H' + (i + 1) + ' — ' + count).join(' · ')}</dd></div>
          <div><dt>Sitemap</dt><dd>{page.inSitemap ? 'Включена' : 'Отсутствует'}</dd></div>
          {page.facts && <>
            <div><dt>Есть в карточке</dt><dd>{fieldIds.filter(id => page.facts?.includes(id)).map(id => fields[id]).join(', ') || 'Нет данных по выбранным полям'}</dd></div>
            <div><dt>Нет сведений</dt><dd>{fieldIds.filter(id => !page.facts?.includes(id)).map(id => fields[id]).join(', ') || 'Все поля заполнены'}</dd></div>
          </>}
        </dl>
      </div>}
    </li>
  )
}

function AuditResults({ report, history, traffic }: { report: Report; history: History; traffic: Traffic }) {
  const [scope, setScope] = useState('all')
  const [kind, setKind] = useState('all')
  const [query, setQuery] = useState('')
  const [current, setCurrent] = useState(1)
  const table = useRef<HTMLElement>(null)
  const { pages, checks } = report
  const sorted = useMemo(() => pages.slice().sort((a, b) =>
    b.issues.length - a.issues.length || Number(b.indexable) - Number(a.indexable) ||
    Number(b.kind === 'program') - Number(a.kind === 'program')), [pages])
  const rows = useMemo(() => {
    const term = query.trim().toLowerCase()
    return sorted.filter(p => matches(p, scope) && (kind === 'all' || p.kind === kind) &&
      (!term || [p.title, p.path, displayPath(p.path), p.canonical].join(' ').toLowerCase().includes(term)))
  }, [sorted, scope, kind, query])
  const pageSize = 10
  const count = Math.ceil(rows.length / pageSize)
  const offset = (current - 1) * pageSize
  function go(page: number) {
    setCurrent(page)
    table.current?.focus({ preventScroll: true })
    table.current?.scrollIntoView({ block: 'start' })
  }
  function filter(scope: string) {
    setQuery('')
    setKind('all')
    setScope(scope)
    go(1)
  }
  return (
    <div className="seo-results">
      <div className="seo-grid">
        <Coverage report={report} filter={filter} />
        <Completeness pages={pages} filter={filter} />
        <CheckList report={report} filter={filter} />
        <TrafficPanel traffic={traffic} />
      </div>
      <HistoryPanel history={history} />
      <section className="admin-panel seo-pages" aria-labelledby="seo-page-title" ref={table} tabIndex={-1}>
        <header>
          <div><h3 className="admin-panel-title" id="seo-page-title">Страницы сайта</h3>
            <p aria-live="polite">В выборке {number(rows.length)} из {number(pages.length)}</p>
          </div>
          <button className="secondary seo-export" disabled={!rows.length} onClick={() => exportRows(rows, checks, report.at)}>
            <Icon name="description" size={17} />Скачать CSV
          </button>
        </header>
        <div className="seo-controls admin-user-filters">
          <label className="admin-search seo-search"><Icon name="search" size={19} />
            <input type="search" aria-label="Найти страницу по названию или адресу" placeholder="Название или URL"
              value={query} onChange={event => { setQuery(event.target.value); setCurrent(1) }} />
          </label>
          <select aria-label="Тип страницы" value={kind} onChange={event => { setKind(event.target.value); setCurrent(1) }}>
            <option value="all">Все типы</option>
            {Object.entries(kinds).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
          <select aria-label="Критерий отбора" value={scope} onChange={event => { setScope(event.target.value); setCurrent(1) }}>
            <option value="all">Все страницы</option>
            <option value="allowed">Индексация разрешена</option>
            <option value="closed">Индексация закрыта</option>
            <option value="map">В Sitemap</option>
            <option value="issues">С замечаниями</option>
            <optgroup label="Причина исключения">
              {exclusionIds.filter(id => pages.some(p => p.excluded === id)).map(id =>
                <option value={'reason:' + id} key={id}>{exclusions[id][0]}</option>)}
            </optgroup>
            {checks.filter(c => c.failed).map(c => <option value={'check:' + c.id} key={c.id}>{c.label}</option>)}
            {['gap:', 'openGap:'].map(prefix =>
              <optgroup key={prefix} label={prefix === 'gap:' ? 'Пропуски во всех карточках' : 'Пропуски в открытых карточках'}>
                {fieldIds.map(id => <option value={prefix + id} key={id}>
                  {fields[id]} · нет данных{prefix === 'openGap:' ? ' в открытых' : ''}
                </option>)}
              </optgroup>)}
          </select>
          {(query || scope !== 'all' || kind !== 'all') && <button className="admin-text-action" onClick={() => filter('all')}>Сбросить</button>}
        </div>
        {rows.length ? <>
          <div className="seo-row seo-columns" aria-hidden="true">
            <span>Страница</span><span>Тип</span><span>Индексация</span><span>Поля GEO</span><span>Отчёт</span>
          </div>
          <ul>{rows.slice(offset, offset + pageSize).map(page => <PageRow key={page.path} page={page} checks={checks} />)}</ul>
          {count > 1 && <nav className="admin-pager seo-pager" aria-label="Страницы отчёта">
            <button className="secondary" aria-label="Назад" disabled={current === 1} onClick={() => go(current - 1)}><Icon name="arrow_back" size={18} /></button>
            <span>Страница {current} из {count}</span>
            <button className="secondary" aria-label="Далее" disabled={current === count} onClick={() => go(current + 1)}><Icon name="arrow_forward" size={18} /></button>
          </nav>}
        </> : <p className="admin-placeholder">Нет страниц с такими параметрами.</p>}
      </section>
    </div>
  )
}

export function SearchAnalysis() {
  const { data, busy, problem, start } = useAudit()
  const progress = data?.progress
  const report = data?.report
  return (
    <section className="admin-overview seo-overview" aria-labelledby="seo-title">
      <header>
        <div><h2 id="seo-title">SEO и GEO</h2>
          <p>{data?.origin ? new URL(data.origin).host : data ? 'Режим предпросмотра' : 'Grantbrain'} · HTML на сервере
            {report && <> · <time dateTime={report.at}>{shortDate(report.at)} мск</time></>}
          </p>
        </div>
        <button className="primary seo-start" disabled={busy} onClick={start}>
          <Icon name={busy ? 'schedule' : 'search'} size={19} />
          {busy ? 'Идёт проверка' : report ? 'Проверить снова' : 'Повторить'}
        </button>
      </header>
      {problem && <div role="alert" className="seo-advice">{problem}</div>}
      {busy && <div className="seo-progress admin-panel" role="status">
        <span>{progress ? 'Проверяем страницы сайта' : 'Загружаем данные'}</span>
        {progress?.total ? <b>{number(progress.done)} из {number(progress.total)}</b> : null}
        <progress max={progress?.total || 1} value={progress?.total ? progress.done : undefined} />
      </div>}
      {report && data ? <AuditResults key={report.at} report={report} history={data.history} traffic={data.traffic} /> :
        <div className="seo-grid">
          <section className="admin-panel seo-intro">
            <h3 className="admin-panel-title">Что входит в проверку</h3>
            <p>Сервер проверяет заголовки, описания, правила индексации и разметку каждой страницы. Для программ он также проверяет ссылки на источники и полноту условий.</p>
            <p>Можно перейти в другой раздел. Результат сохранится в админке.</p>
          </section>
          {data && <TrafficPanel traffic={data.traffic} />}
        </div>}
    </section>
  )
}

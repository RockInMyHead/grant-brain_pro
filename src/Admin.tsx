import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { Icon, useSession } from './shared'
import type { glyphs } from './glyphs'
import mark from './assets/mark.svg'
import { navigate } from './routes'
import './account.css'
import './admin.css'
import { SearchAnalysis } from './SearchAnalysis'

type Day = { date: string; registrations: number; activeUsers: number | null }
type EventKind =
  | 'register'
  | 'login'
  | 'verify'
  | 'favorite_added'
  | 'favorite_removed'
  | 'application_saved'
  | 'application_ready'
  | 'application_removed'
type Activity = { id: string; kind: EventKind; user: { id: number; name: string }; at: string }
type Dashboard = {
  days: number
  trackingSince: string | null
  totals: {
    users: number
    verifiedUsers: number
    activeUsers: number
    applications: number
    draftApplications: number
    readyApplications: number
  }
  series: Day[]
  activity: Activity[]
}
type DirectoryUser = {
  id: number
  name: string
  email: string
  company: string
  region: string
  emailVerified: boolean
  isAdmin: boolean
  createdAt: string
  lastActiveAt: string | null
  applications: number
  favorites: number
}
type UserPage = { items: DirectoryUser[]; page: number; pageSize: number; total: number; pages: number }
type Period = 7 | 30 | 90
type Status = 'all' | 'verified' | 'unverified'
type IconName = keyof typeof glyphs

const dayFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'short', timeZone: 'Europe/Moscow',
})
const timeFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow',
})
const creationFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Moscow',
})
const number = new Intl.NumberFormat('ru-RU')
const labelDate = (date: string) => dayFormat.format(new Date(date))
const initials = (name: string) =>
  name.trim().split(/\s+/u).slice(0, 2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase('ru-RU')

type Result<T> = { data: T; error?: never } | { data?: never; error: string }

function useAdminData<T>(url: string) {
  const [request, setRequest] = useState(0)
  const [result, setResult] = useState<{ url: string; request: number; value: Result<T> }>()
  useEffect(() => {
    const controller = new AbortController()
    async function read() {
      try {
        const response = await fetch(url, {
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        })
        if (!response.ok) {
          const { error } = await response.json().catch(() => ({}))
          throw new Error(error || 'Не удалось загрузить данные.')
        }
        const data = await response.json() as T
        if (!controller.signal.aborted) setResult({ url, request, value: { data } })
      } catch (error) {
        const message = error instanceof Error && error.name === 'Error'
          ? error.message : 'Не удалось загрузить данные.'
        if (!controller.signal.aborted) setResult({ url, request, value: { error: message } })
      }
    }
    void read()
    return () => controller.abort()
  }, [url, request])
  return {
    value: result?.url === url && result.request === request ? result.value : undefined,
    retry: () => setRequest(count => count + 1),
  }
}

function Loading({ label }: { label: string }) {
  return <p className="admin-placeholder" role="status">{label}</p>
}
function Failure({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="admin-placeholder">
      <p role="alert">{message}</p>
      <button className="secondary" onClick={retry}>Повторить</button>
    </div>
  )
}
function Avatar({ name, variant = 0 }: { name: string; variant?: number }) {
  return <span className="admin-avatar" data-tone={variant % 4} aria-hidden="true">{initials(name)}</span>
}
function Metric({ icon, label, value, detail, tone }: {
  icon: IconName; label: string; value: number; detail: string; tone: string
}) {
  return (
    <div className="admin-metric" data-tone={tone}>
      <div><span className="admin-metric-icon"><Icon name={icon} size={20} /></span><dt>{label}</dt></div>
      <dd><strong>{number.format(value)}</strong><span>{detail}</span></dd>
    </div>
  )
}

function Trend({ series, trackingSince }: Pick<Dashboard, 'series' | 'trackingSince'>) {
  const [selected, setSelected] = useState(series.length - 1)
  const index = Math.min(series.length - 1, selected)
  const point = series[index]
  const max = Math.max(4, Math.ceil(Math.max(...series.flatMap(day => [day.registrations, day.activeUsers ?? 0])) / 4) * 4)
  const ticks = Array.from(new Set([0, Math.round((series.length - 1) / 3), Math.round((series.length - 1) * 2 / 3), series.length - 1]))
  return (
    <section className="admin-panel admin-chart" aria-labelledby="admin-chart-heading">
      <header>
        <div><strong className="admin-panel-title" id="admin-chart-heading">Динамика по дням</strong><p>Московское время</p></div>
        <div className="admin-chart-legend">
          <span><i />Активные</span><span><i />Регистрации</span>
        </div>
      </header>
      {point ? <>
        <div className="admin-chart-selection" aria-live="polite">
          <strong>{labelDate(point.date)}</strong>
          <span>Активные <b>{point.activeUsers === null ? '—' : number.format(point.activeUsers)}</b></span>
          <span>Регистрации <b>{number.format(point.registrations)}</b></span>
        </div>
        <div className="admin-plot" aria-hidden="true">
          <div className="admin-plot-axis">{[max, max * 0.75, max * 0.5, max * 0.25, 0].map(value => <span key={value}>{number.format(value)}</span>)}</div>
          <div className="admin-plot-body">
            <div className="admin-plot-bars" data-dense={series.length > 40} style={{ gridTemplateColumns: `repeat(${series.length}, minmax(0, 1fr))` }}>
              {series.map((day, i) => (
                <button key={day.date} type="button" tabIndex={-1} data-current={i === index}
                  aria-label={labelDate(day.date)} onClick={() => setSelected(i)}>
                  <span style={{ height: `${((day.activeUsers ?? 0) / max) * 100}%` }} />
                  <span style={{ height: `${(day.registrations / max) * 100}%` }} />
                </button>
              ))}
            </div>
            <div className="admin-plot-dates">{ticks.map(i => series[i] && <span key={i}>{labelDate(series[i].date)}</span>)}</div>
          </div>
        </div>
        {series.length > 1 && <label className="admin-day-picker">
          <span>День на графике</span>
          <input type="range" min={0} max={series.length - 1} value={index}
            aria-valuetext={labelDate(point.date)} onChange={event => setSelected(Number(event.target.value))} />
        </label>}
      </> : <Loading label="За этот период нет данных для графика." />}
      {trackingSince && <p className="admin-chart-note">Регистрации берём из базы аккаунтов. Остальные события записываются с {creationFormat.format(new Date(trackingSince))}</p>}
    </section>
  )
}

const events: Record<EventKind, { label: string; icon: IconName; tone: string }> = {
  register: { label: 'Регистрация', icon: 'star', tone: 'mint' },
  login: { label: 'Вход в аккаунт', icon: 'arrow_forward', tone: 'blue' },
  verify: { label: 'Подтверждение почты', icon: 'verified', tone: 'mint' },
  favorite_added: { label: 'Программа в избранном', icon: 'bookmark', tone: 'blue' },
  favorite_removed: { label: 'Удаление из избранного', icon: 'bookmark_border', tone: 'blue' },
  application_saved: { label: 'Сохранение черновика', icon: 'description', tone: 'amber' },
  application_ready: { label: 'Заявка готова к подаче', icon: 'assignment', tone: 'mint' },
  application_removed: { label: 'Удаление черновика', icon: 'description', tone: 'amber' },
}

function RecentActivity({ items }: { items: Activity[] }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <section className="admin-panel admin-activity" aria-labelledby="admin-activity-heading">
      <header><div><strong className="admin-panel-title" id="admin-activity-heading">Последние события</strong><p>Действия пользователей за период</p></div><Icon name="schedule" size={20} /></header>
      {items.length ? (
        <>
          <ul>{items.slice(0, expanded ? undefined : 6).map(item => {
            const event = events[item.kind] ?? { label: 'Действие в аккаунте', icon: 'info', tone: 'blue' }
            return <li key={item.id}>
              <span className="admin-event-icon" data-tone={event.tone}><Icon name={event.icon} size={17} /></span>
              <div><strong>{event.label}</strong><span>{item.user.name}</span></div>
              <time dateTime={item.at}>{timeFormat.format(new Date(item.at))}</time>
            </li>
          })}</ul>
          {items.length > 6 && <button className="admin-text-action" onClick={() => setExpanded(open => !open)} aria-expanded={expanded}>
            {expanded ? 'Свернуть' : 'Показать больше'} <Icon name={expanded ? 'keyboard_arrow_up' : 'keyboard_arrow_down'} size={18} />
          </button>}
        </>
      ) : <div className="admin-placeholder"><Icon name="schedule" size={25} /><p>За выбранный период событий нет.</p></div>}
    </section>
  )
}

function Directory({ sectionRef }: { sectionRef: RefObject<HTMLElement | null> }) {
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<Status>('all')
  const [page, setPage] = useState(1)
  const params = new URLSearchParams({ q: query, status, page: String(page) })
  const { value, retry } = useAdminData<UserPage>('/api/admin/users?' + params)
  const data = value?.data
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPage(1)
    setQuery(input.trim())
  }
  return (
    <section className="admin-panel admin-users" ref={sectionRef} tabIndex={-1} aria-labelledby="admin-users-heading">
      <header>
        <div><h3 className="admin-panel-title" id="admin-users-heading">Пользователи</h3><p>{data ? `Найдено: ${number.format(data.total)}` : 'Аккаунты Grantbrain'}</p></div>
        <form className="admin-user-filters" role="search" onSubmit={search}>
          <label className="admin-search"><Icon name="search" size={19} />
            <input type="search" aria-label="Поиск пользователей" placeholder="Имя, почта, компания, регион"
              value={input} maxLength={120} onChange={event => setInput(event.target.value)} />
          </label>
          <button className="secondary admin-search-submit">Найти</button>
          <select aria-label="Статус подтверждения почты" value={status} onChange={event => {
            setStatus(event.target.value as Status)
            setPage(1)
          }}>
            <option value="all">Любой статус</option>
            <option value="verified">Почта подтверждена</option>
            <option value="unverified">Почта не подтверждена</option>
          </select>
          {query && <button type="button" className="admin-text-action" onClick={() => {
            setInput('')
            setQuery('')
            setPage(1)
          }}>Сбросить поиск</button>}
        </form>
      </header>
      {!value ? <Loading label="Загружаем пользователей…" /> : value.error ? <Failure message={value.error} retry={retry} /> :
        data && <>
          {data.items.length ? <div className="admin-table-scroll" tabIndex={0} role="region" aria-label="Список пользователей">
            <table className="admin-table">
              <thead><tr>
                <th scope="col">Пользователь</th><th scope="col">Компания и регион</th><th scope="col">Статус</th>
                <th scope="col">Регистрация</th><th scope="col">Последняя активность</th><th scope="col">Заявки</th><th scope="col">Избранное</th>
              </tr></thead>
              <tbody>{data.items.map(user => <tr key={user.id}>
                <td data-label="Пользователь"><div className="admin-user-cell"><Avatar name={user.name} variant={user.id} />
                  <div><strong>{user.name}</strong><small>{user.email}</small></div></div></td>
                <td data-label="Компания и регион">{user.company || user.region || '—'}{user.company && user.region && <small>{user.region}</small>}</td>
                <td data-label="Статус"><span className="admin-tag" data-verified={user.emailVerified}>{user.emailVerified ? 'Почта подтверждена' : 'Почта не подтверждена'}</span>
                  {user.isAdmin && <small>Администратор</small>}</td>
                <td data-label="Регистрация"><time dateTime={user.createdAt}>{creationFormat.format(new Date(user.createdAt))}</time></td>
                <td data-label="Активность">{user.lastActiveAt ? <time dateTime={user.lastActiveAt}>{timeFormat.format(new Date(user.lastActiveAt))}</time> : '—'}</td>
                <td data-label="Заявки">{number.format(user.applications)}</td>
                <td data-label="Избранное">{number.format(user.favorites)}</td>
              </tr>)}</tbody>
            </table>
          </div> : <div className="admin-placeholder"><Icon name="search_off" size={26} /><p>{query || status !== 'all' ? 'По выбранным условиям ничего не найдено.' : 'Зарегистрированных пользователей пока нет.'}</p></div>}
          {data.pages > 1 && <nav className="admin-pager" aria-label="Страницы списка пользователей">
            <button className="secondary" aria-label="Предыдущая страница" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}><Icon name="arrow_back" size={18} /></button>
            <span>Страница {data.page} из {data.pages}</span>
            <button className="secondary" aria-label="Следующая страница" disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)}><Icon name="arrow_forward" size={18} /></button>
          </nav>}
        </>}
    </section>
  )
}

export function AdminAccess({ children }: { children?: ReactNode }) {
  return <main className="container admin-denied"><h1>Доступ к админке ограничен</h1>
    {children ?? <>
      <h2>Нужны права администратора</h2>
      <p>Проверьте в личном кабинете, под каким адресом вы вошли.</p>
    </>}
    <h3>Другие разделы Grantbrain</h3>
    <nav className="admin-access-actions" aria-label="Другие разделы Grantbrain">
      <a className="secondary" href="#/account">Личный кабинет</a>
      <a className="secondary" href="/">На главную</a>
    </nav>
  </main>
}

export function AdminLogin() {
  const { mutate } = useSession()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const data = new FormData(form)
    setBusy(true)
    setError('')
    try {
      await mutate('/login', {
        email: String(data.get('email') ?? '').trim(),
        password: String(data.get('password') ?? ''),
      })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось войти. Повторите попытку.')
    } finally {
      setBusy(false)
    }
  }
  return <main className="container admin-denied">
    <h1>Вход в админку</h1>
    <h2>Логин и пароль</h2>
    <form className="account-form admin-login" data-action="/login" onSubmit={submit} aria-busy={busy}>
      <fieldset disabled={busy}>
        <label>
          Электронная почта
          <input name="email" type="email" autoComplete="username" spellCheck={false}
            autoCapitalize="none" maxLength={254} required placeholder="name@example.ru" />
        </label>
        <label>
          Пароль
          <input name="password" type="password" autoComplete="current-password"
            minLength={10} maxLength={128} required placeholder="Введите пароль" />
        </label>
      </fieldset>
      {error && <p className="account-error" role="alert">{error}</p>}
      <div className="account-submit">
        <button className="primary" type="submit">{busy ? 'Входим…' : 'Войти'}</button>
      </div>
    </form>
    <h3>Другие разделы Grantbrain</h3>
    <nav className="admin-access-actions" aria-label="Другие разделы Grantbrain">
      <a className="secondary" href="/">На главную</a>
    </nav>
  </main>
}

function adminLink(event: MouseEvent<HTMLAnchorElement>, href: string) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
  event.preventDefault()
  navigate(href)
}

function Overview() {
  const [period, setPeriod] = useState<Period>(30)
  const { value, retry } = useAdminData<Dashboard>(`/api/admin/dashboard?days=${period}`)
  return (
    <section className="admin-overview" aria-labelledby="admin-overview-heading">
      <header><div><h2 id="admin-overview-heading">Обзор активности</h2><p>Регистрации, действия пользователей и подготовка заявок</p></div>
        <div className="admin-period" role="group" aria-label="Период статистики">
          {([7, 30, 90] as const).map(days => <button key={days} type="button" aria-pressed={period === days}
            onClick={() => setPeriod(days)}>{days} дн.</button>)}
        </div>
      </header>
      {!value ? <Loading label="Загружаем статистику…" /> : value.error ? <Failure message={value.error} retry={retry} /> :
        value.data && <>
          <dl className="admin-metrics">
            <Metric icon="assignment" label="Пользователи" value={value.data.totals.users} detail="Всего аккаунтов" tone="blue" />
            <Metric icon="schedule" label="Активные" value={value.data.totals.activeUsers} detail={`За ${period} дн.`} tone="hero" />
            <Metric icon="verified" label="Подтверждённая почта" value={value.data.totals.verifiedUsers} detail="Всего аккаунтов" tone="mint" />
            <Metric icon="description" label="Заявки" value={value.data.totals.applications}
              detail={`${number.format(value.data.totals.draftApplications)} черновиков · ${number.format(value.data.totals.readyApplications)} готовых`} tone="amber" />
          </dl>
          <div className="admin-overview-grid">
            <Trend key={period} series={value.data.series} trackingSince={value.data.trackingSince} />
            <RecentActivity key={period} items={value.data.activity} />
          </div>
        </>}
    </section>
  )
}

export function Admin({ tab }: { tab: string | null }) {
  const { user, logout } = useSession()
  const [logoutError, setLogoutError] = useState('')
  const top = useRef<HTMLElement>(null)
  const users = useRef<HTMLElement>(null)
  const current = tab === 'seo' || tab === 'users' ? tab : 'overview'

  function focusSection(dest: 'overview' | 'users' | 'seo') {
    const section = dest === 'users' ? users.current : top.current
    section?.focus({ preventScroll: true })
    if (dest === 'users') section?.scrollIntoView({ block: 'start' })
    else window.scrollTo(0, 0)
  }
  useEffect(() => { focusSection(current) }, [current])

  return (
    <div className="admin-shell">
      <aside className="admin-rail">
        <a className="admin-brand" href="/"><img src={mark} alt="" />Grantbrain</a>
        <nav aria-label="Навигация администратора">
          <a href="/admin" aria-current={current === 'overview' ? 'location' : undefined}
            onClick={(event) => { adminLink(event, '/admin'); if (current === 'overview') focusSection('overview') }}>
            <Icon name="calendar_month" size={20} />Обзор
          </a>
          <a href="/admin?tab=users" aria-current={current === 'users' ? 'location' : undefined}
            onClick={(event) => { adminLink(event, '/admin?tab=users'); if (current === 'users') focusSection('users') }}>
            <Icon name="assignment" size={20} />Пользователи
          </a>
          <a href="/admin?tab=seo" aria-current={current === 'seo' ? 'page' : undefined}
            onClick={(event) => { adminLink(event, '/admin?tab=seo'); if (current === 'seo') focusSection('seo') }}>
            <Icon name="search" size={20} />SEO и GEO
          </a>
          <a href="/journal"><Icon name="description" size={20} />Журнал</a>
        </nav>
        <a className="admin-site-link" href="/"><Icon name="arrow_back" size={19} />На сайт</a>
      </aside>
      <main className="admin-main" ref={top} tabIndex={-1}>
        <div className="admin-top">
          <h1>Панель администратора</h1>
          {user && <div className="admin-account"><Avatar name={user.name} /><span>{user.name}</span>
            <button type="button" className="admin-text-action"
              onClick={() => void logout().catch(() => setLogoutError('Не удалось выйти. Повторите попытку.'))}>Выйти</button>
          </div>}
        </div>
        {logoutError && <p className="admin-logout-error" role="alert">{logoutError}</p>}
        <div className="admin-content">
          {current === 'seo' ? <SearchAnalysis /> : <>
            <Overview />
            <Directory sectionRef={users} />
          </>}
        </div>
      </main>
    </div>
  )
}

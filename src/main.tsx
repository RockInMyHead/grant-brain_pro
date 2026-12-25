import { Sources } from './Sources'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/onest'
import '@fontsource-variable/playfair-display/wght-italic.css'
import '@fontsource/sora/latin-700.css'
import './style.css'
import svg from './assets/mark.svg?raw'
import {
  SessionProvider,
  useSession,
  Artwork,
  Bookmark,
  Icon,
  useCatalog,
  CatalogProvider,
  sky,
} from './shared'
import { Auth, Account } from './Account'
import { loginRoute } from './session'
import { Catalog, catalogHeading } from './Catalog'
import { About } from './About'
import { ProgramDetail, Applications, Apply } from './Programs'
import { isPublicRoute, navigate, readRoute, routeHref } from './routes'

import './live.css'

const mark = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
document.querySelector<HTMLLinkElement>('link[rel=icon]')!.href = mark
const initialPath = location.pathname + location.search
const initialTitle = document.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content

const nav = [
  ['/', 'Главная'],
  ['/catalog', 'Каталог программ'],
  ['/applications', 'Мои заявки'],
  ['/about', 'О каталоге'],
  ['/sources', 'Источники'],
]

function Header({ path, savedOnly }: { path: string; savedOnly: boolean }) {
  const { user, applications, booking, saved, notices, markRead, logout } = useSession()
  const [error, setError] = useState('')
  const initials = user?.name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join('')
    .toUpperCase()
  const [panel, setPanel] = useState('')
  const container = useRef<HTMLElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const active = path.startsWith('/apply/')
    ? '/applications'
    : path.startsWith('/program/')
      ? '/catalog'
      : path === '/confirmation'
        ? '/booking'
        : path
  const toggle = (key: string) => {
    trigger.current = document.activeElement as HTMLElement
    setPanel(panel === key ? '' : key)
    if (key === 'news') markRead()
  }
  useEffect(() => {
    function away(e: PointerEvent) {
      if (!container.current?.contains(e.target as Node)) setPanel('')
    }
    function esc(e: KeyboardEvent) {
      if (e.key === 'Escape' && panel) {
        setPanel('')
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [panel])
  return (
    <header
      ref={container}
      className={'site-head' + (path === '/' ? ' on-home' : '')}
      onClick={(e) => {
        if ((e.target as Element).closest('a')) setPanel('')
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setPanel('')
      }}
    >
      <div className="container header-row">
        <a className="brand" href="/" aria-label="Grantbrain — главная">
          <img src={mark} alt="" />
          Grantbrain
        </a>
        <nav
          className={'main-nav' + (panel === 'menu' ? ' opened' : '')}
          aria-label="Основная навигация"
        >
          {nav
            .filter(([href]) => href !== '/sources' || user?.admin)
            .map(([href, label]) => (
              <a key={href} href={routeHref(href)} aria-current={active === href ? 'page' : undefined}>
                {label}
                {href === '/applications' && !!applications.length && (
                  <small>{applications.length}</small>
                )}
              </a>
            ))}
          {!user && (
            <a className="menu-register" href="#/register">
              Регистрация
            </a>
          )}
        </nav>
        <div className="head-actions">
          {!user ? (
            <div className="guest-links">
              <a href="#/login">Войти</a>
              <a className="primary" href="#/register">
                Регистрация
              </a>
            </div>
          ) : (
            <>
              <a
                className={'utility' + (savedOnly ? ' is-saved' : '')}
                href="#/catalog?saved=1"
                aria-label={'Избранное, ' + saved.length}
                title="Избранное"
              >
                <Icon name="bookmark" size={25} />
              </a>
              <button
                aria-label="Уведомления"
                title="Уведомления"
                className="utility"
                onClick={() => toggle('news')}
                aria-expanded={panel === 'news'}
              >
                <Icon name="notifications" size={25} />
                {notices.some((n) => !n.seen) && <i />}
              </button>
              <span className="head-sep" />
              <button
                className="user-toggle"
                aria-label={'Профиль: ' + user.name}
                onClick={() => toggle('user')}
                aria-expanded={panel === 'user'}
              >
                <span>{initials}</span>
                <Icon name="keyboard_arrow_down" size={20} />
              </button>
            </>
          )}
          <button
            className="menu-toggle utility"
            aria-label="Меню"
            aria-expanded={panel === 'menu'}
            onClick={() => toggle('menu')}
          >
            <Icon name={panel === 'menu' ? 'close' : 'menu'} size={27} />
          </button>
        </div>
        {user && panel === 'news' && (
          <section className="dropdown news-panel">
            <h2>Уведомления</h2>
            {!notices.length && <p>Здесь будут новости о ваших заявках и консультациях.</p>}
            {notices.map((n) => (
              <a key={n.id} href={routeHref(n.path)}>
                <Icon name={n.path === '/confirmation' ? 'event_available' : 'assignment'} />
                {n.message}
              </a>
            ))}
          </section>
        )}
        {user && panel === 'user' && (
          <section className="dropdown">
            <h2>{user.name}</h2>
            <a href="#/account">
              <Icon name="assignment" />
              Личный кабинет
            </a>
            <a href="#/applications">
              <Icon name="description" />
              Мои заявки ({applications.length})
            </a>
            <a href="#/catalog?saved=1">
              <Icon name="bookmark" />
              Избранное ({saved.length})
            </a>
            {booking && (
              <a href="#/confirmation">
                <Icon name="videocam" />
                Моя консультация
              </a>
            )}
            <button className="signout" onClick={() => void logout().catch((e) => setError(e.message))}>
              Выйти
            </button>
            {error && <p role="alert">{error}</p>}
          </section>
        )}
      </div>
    </header>
  )
}

function Home() {
  const { programs } = useCatalog()
  const available = programs.filter((p) => ['open', 'upcoming', 'unknown'].includes(p.status))
  const selected = [
    available.find((p) => p.status === 'open'),
    available.find((p) => p.status === 'upcoming'),
    available.find(
      (p) =>
        p.max &&
        p.index === 2 &&
        p.title.length < 75 &&
        p.regions.length &&
        /за[её]м|займ/iu.test(p.title),
    ),
  ]
  const picks = [
    ...new Set([...selected, ...available].filter((p): p is (typeof programs)[number] => !!p)),
  ].slice(0, 3)
  return (
    <main className="home">
      <section className="home-hero">
        <div className="panorama">
          <img src={sky} alt="" />
        </div>
        <div className="container hero-copy">
          <h1>
            Финансирование <em>для бизнеса</em>
          </h1>
          <p>Найдите гранты, субсидии, займы и акселераторы для бизнеса в России.</p>
          <form className="hero-search" role="search" action="/catalog">
            <label>
              <Icon name="auto_awesome" size={25} />
              <input
                type="search"
                name="q"
                aria-label="На что нужны деньги?"
                placeholder="На что нужны деньги?"
              />
            </label>
            <button className="primary" aria-label="Подобрать">
              Подобрать <Icon name="arrow_forward" />
            </button>
          </form>
          <div className="suggestions">
            <span>Например</span>
            {['акселератор', 'оборудование', 'экспорт'].map((s) => (
              <a key={s} href={'/catalog?q=' + encodeURIComponent(s)}>
                {s}
              </a>
            ))}
          </div>
        </div>
      </section>
      <section className="container picks">
        <div className="picks-heading">
          <h2>Программы поддержки</h2>
          <a href="/catalog">
            Все программы <Icon name="arrow_forward" size={22} />
          </a>
        </div>
        <div className="pick-grid">
          {picks.map((p, i) => (
            <article key={p.id} className="pick-card">
              <div className="pick-image">
                <Artwork index={i} />
                <span className={'pick-type type-' + p.index}>{p.type}</span>
                <strong>{p.amount || p.sourceName}</strong>
              </div>
              <div className="pick-body">
                <div className="pick-title">
                  <h3>
                    <a href={'/program/' + p.id}>{p.title}</a>
                  </h3>
                  <Bookmark id={p.id} />
                </div>
                <div className="pick-meta">
                  <span>
                    <Icon name="location_on" size={19} />
                    {p.region}
                  </span>
                  <span>
                    <Icon name="calendar_month" size={19} />
                    {p.deadline ? p.dateLabel : p.statusText}
                  </span>
                </div>
              </div>
            </article>
          ))}
        </div>
        {!picks.length && (
          <p className="live-empty">Нет актуальных карточек. Откройте каталог программ.</p>
        )}
        <a className="live-link" href="/about">
          <Icon name="schedule" size={18} />
          Как обновляются данные <Icon name="arrow_forward" size={18} />
        </a>
      </section>
      <section className="container home-guide" aria-labelledby="home-guide-title">
        <div className="home-guide-panel">
          <header>
            <h2 id="home-guide-title">Как получить поддержку</h2>
            <a className="secondary" href="/catalog">
              Открыть каталог <Icon name="arrow_forward" size={20} />
            </a>
          </header>
          <ol>
            <li><Icon name="search" /><h3>Найдите программу</h3><p>Выберите регион и вид поддержки. Сохраните подходящие варианты в избранное.</p></li>
            <li><Icon name="description" /><h3>Сверьте условия</h3><p>Откройте сайт организатора и проверьте сроки, требования и список документов.</p></li>
            <li><Icon name="assignment" /><h3>Подготовьте заявку</h3><p>Соберите черновик в личном кабинете и подайте заявку на сайте организатора.</p></li>
          </ol>
        </div>
      </section>
    </main>
  )
}

function Appointments() {
  const { booking, mutate } = useSession()
  const [error, setError] = useState('')
  return (
    <main className="container sources-page">
      <h1>Консультации</h1>
      <section>
        {booking ? (
          <>
            <h2>Сохранённая запись</h2>
            <p>
              {booking.day} января в {booking.time} мск. Запись хранится локально. Подтверждения от
              эксперта нет.
            </p>
            <button
              className="secondary"
              onClick={() => void mutate('/booking/cancel').catch((e) => setError(e.message))}
            >
              Отменить запись
            </button>
            {error && <p role="alert">{error}</p>}
          </>
        ) : (
          <>
            <h2>Расписание пока недоступно</h2>
            <p>
              По вопросам подачи заявки обратитесь к организатору. В карточке каждой программы есть
              ссылка на его сайт.
            </p>
            <a href="/catalog" className="secondary">
              Открыть каталог
            </a>
          </>
        )}
      </section>
    </main>
  )
}

function Redirect({ to }: { to: string }) {
  useEffect(() => {
    navigate(to, true)
  }, [to])
  return null
}

function App() {
  const { programs, regions } = useCatalog()
  const [route, setRoute] = useState(readRoute)
  const { user, refresh } = useSession()
  useEffect(() => {
    const handle = () => {
      const next = readRoute()
      if (location.hash.startsWith('#/') && isPublicRoute(next)) {
        history.replaceState(history.state, '', next)
      }
      setRoute(next)
    }
    handle()
    addEventListener('hashchange', handle)
    addEventListener('popstate', handle)
    return () => {
      removeEventListener('hashchange', handle)
      removeEventListener('popstate', handle)
    }
  }, [])
  const queryStart = route.indexOf('?')
  const path = queryStart === -1 ? route : route.slice(0, queryStart)
  const params = queryStart === -1 ? '' : route.slice(queryStart + 1)
  const query = new URLSearchParams(params)
  const program = programs.find((p) => path === '/program/' + p.id)
  const applying = programs.find((p) => path === '/apply/' + p.id)
  const savedOnly = path === '/catalog' && query.get('saved') === '1'
  const requiresLogin =
    savedOnly || applying || ['/account', '/applications', '/booking', '/confirmation'].includes(path)
  const destination = query.get('next') || '/account'
  const next =
    /^\/(account|applications|booking|confirmation|catalog|about|sources|apply\/[a-z0-9-]+|program\/[a-z0-9-]+)?(\?[^#]*)?$/.test(
      destination,
    )
      ? destination
      : '/account'
  const titles: Record<string, string> = {
    '/account': 'Личный кабинет',
    '/login': 'Вход',
    '/register': 'Регистрация',
    '/recover': 'Восстановление доступа',
    '/confirmation': 'Подтверждение записи',
  }
  const region = query.get('region')
  const knownRegion = region && (
    region === 'Вся Россия' ||
    regions.some((entry) => entry.name === region) ||
    programs.some((entry) => entry.regions.includes(region))
  )
  const title =
    path === '/catalog'
      ? catalogHeading(query, knownRegion ? region : null)
      : (program?.title ?? applying?.title ?? titles[path] ??
        (path === '/sources' && !user?.admin ? undefined : nav.find((n) => n[0] === path)?.[1]))
  useEffect(() => {
    document.title =
      (!savedOnly && route === initialPath && initialTitle) ||
      (title || 'Страница не найдена') + ' — Grantbrain'
  }, [route, savedOnly, title])
  useEffect(() => {
    if (!location.hash || location.hash.startsWith('#/')) window.scrollTo(0, 0)
  }, [path])
  useEffect(() => {
    if (path === '/booking' && user) void refresh().catch(() => {})
  }, [path, refresh, user?.id])
  if (!user && requiresLogin) return <Redirect to={loginRoute(route).slice(1)} />
  let content
  if (program) content = <ProgramDetail program={program} />
  else if (applying) content = <Apply key={applying.id} program={applying} />
  else
    switch (path) {
      case '/':
        content = <Home />
        break
      case '/recover':
      case '/login':
      case '/register':
        content = user ? <Redirect to={next} /> : <Auth action={path} next={next} />
        break
      case '/account':
        content = <Account />
        break
      case '/sources':
        content = user?.admin ? <Sources /> : <Redirect to="/catalog" />
        break
      case '/catalog':
        content = <Catalog query={query} />
        break
      case '/about':
        content = <About />
        break
      case '/applications':
        content = <Applications />
        break
      case '/booking':
      case '/confirmation':
        content = <Appointments />
        break
      default:
        content = (
          <main className="container not-found">
            <h1>Страница не найдена</h1>
            <a href="/">На главную</a>
          </main>
        )
    }
  return (
    <div className={path === '/' ? 'site home-site' : 'site'}>
      <Header key={path} path={path} savedOnly={savedOnly} />
      {content}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <SessionProvider>
    <CatalogProvider>
      <App />
    </CatalogProvider>
  </SessionProvider>,
)

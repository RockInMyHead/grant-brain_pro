import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/onest'
import '@fontsource-variable/playfair-display/wght-italic.css'
import '@fontsource/sora/latin-700.css'
import './style.css'
import { Header, mark, nav } from './Header'
import {
  SessionProvider,
  useSession,
  useCatalog,
  CatalogProvider,
} from './shared'
import { Auth, Account } from './Account'
import { loginRoute } from './session'
import { resolvePage, PageMetadata, missingPage } from './PublicPage'
import { Admin, AdminAccess, AdminLogin } from './Admin'
import { Applications, Apply } from './Programs'
import { isAdminRoute, isJournal, isPathRoute, isPublicRoute, navigate, readRoute } from './routes'

const Journal = lazy(() => import('./journal/Journal'))

import './live.css'
import './journal/journal.css'

const root = document.getElementById('root')!
const origin = root.dataset.origin || ''
document.querySelector<HTMLLinkElement>('link[rel=icon]')!.href = mark

function Appointments() {
  const { booking, mutate } = useSession()
  const [error, setError] = useState('')
  return (
    <main className="container appointments-page">
      <h1>Консультации</h1>
      <section>
        {booking ? (
          <>
            <h2>Сохранённая запись</h2>
            <h3>Дата и время консультации</h3>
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
            <h3>Где уточнить условия программы?</h3>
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
  const [route, setRoute] = useState(readRoute)
  const { user } = useSession()
  useEffect(() => {
    const handle = () => {
      const next = readRoute()
      if (location.hash.startsWith('#/') && isPathRoute(next)) {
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
  const adminRoute = isAdminRoute(route)
  const tab = adminRoute ? new URLSearchParams(route.split('?')[1]).get('tab') : null
  useEffect(() => {
    if (adminRoute) window.scrollTo(0, 0)
  }, [adminRoute])
  if (adminRoute) {
    if (!user) return <div className="site">
      <PageMetadata page={{ title: 'Вход в админку — Grantbrain' }} origin={origin} />
      <Header path="/admin" savedOnly={false} />
      <AdminLogin />
    </div>
    return <>
      <PageMetadata page={{ title: !user.admin ? 'Доступ к админке ограничен — Grantbrain' : tab === 'seo' ? 'SEO и GEO — Grantbrain' : 'Панель администратора — Grantbrain' }} origin={origin} />
      {user.admin ? <Admin tab={tab} /> : <AdminAccess />}
    </>
  }
  const path = route.split('?', 1)[0]
  if (isJournal(path)) return (
    <Suspense fallback={null}>
      <Journal key={path} path={path} origin={origin} />
    </Suspense>
  )
  return <CatalogProvider><Site route={route} /></CatalogProvider>
}

function Site({ route }: { route: string }) {
  const data = useCatalog()
  const { programs } = data
  const { user, saved, refresh } = useSession()
  const queryStart = route.indexOf('?')
  const path = queryStart === -1 ? route : route.slice(0, queryStart)
  const query = useMemo(() => new URLSearchParams(queryStart === -1 ? '' : route.slice(queryStart + 1)), [route, queryStart])
  const publicPage = useMemo(() => isPublicRoute(path)
    ? resolvePage(path, query, data, saved)
    : null, [path, query, data, saved])
  const applying = programs.find((p) => path === '/apply/' + p.id)
  const savedOnly = path === '/catalog' && query.get('saved') === '1'
  const requiresLogin =
    savedOnly || applying || ['/account', '/applications', '/booking', '/confirmation'].includes(path)
  const destination = query.get('next') || '/account'
  const next =
    /^\/(account|applications|booking|confirmation|catalog|journal(?:\/[a-z0-9-]+)?|admin|apply\/[a-z0-9-]+|program\/[a-z0-9-]+)?(\?[^#]*)?$/.test(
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
  const title = applying?.title ?? titles[path] ?? nav.find((n) => n[0] === path)?.[1]
  useEffect(() => {
    if (!location.hash || location.hash.startsWith('#/')) window.scrollTo(0, 0)
  }, [path])
  useEffect(() => {
    if (path === '/booking' && user) void refresh().catch(() => {})
  }, [path, refresh, user?.id])
  if (!user && requiresLogin) return <Redirect to={loginRoute(route).slice(1)} />
  let content
  if (publicPage) content = publicPage.content
  else if (applying) content = <Apply key={applying.id} program={applying} />
  else
    switch (path) {
      case '/recover':
      case '/login':
      case '/register':
        content = user ? <Redirect to={next} /> : <Auth action={path} next={next} />
        break
      case '/account':
        content = <Account />
        break
      case '/applications':
        content = <Applications />
        break
      case '/booking':
      case '/confirmation':
        content = <Appointments />
        break
      default:
        content = missingPage.content
    }
  return (
    <div className={path === '/' ? 'site home-site' : 'site'}>
      <PageMetadata page={publicPage ?? { title: (title || 'Страница не найдена') + ' — Grantbrain' }} origin={origin} />
      <Header key={path} path={path} savedOnly={savedOnly} />
      {content}
    </div>
  )
}

// A fragment is local to the browser. Never display the underlying public route as a private screen.
if (location.hash.startsWith('#/')) document.getElementById('initial-page')?.remove()

createRoot(root).render(
  <SessionProvider>
    <App />
  </SessionProvider>,
)

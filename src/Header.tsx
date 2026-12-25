import { useEffect, useRef, useState } from 'react'
import { useSession, Icon } from './shared'
import svg from './assets/mark.svg?raw'
import { routeHref } from './routes'

export const mark = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
export const nav = [
  ['/', 'Главная'],
  ['/catalog', 'Каталог программ'],
  ['/applications', 'Мои заявки'],
  ['/about', 'О каталоге'],
  ['/sources', 'Источники'],
]

export function Header({ path, savedOnly }: { path: string; savedOnly: boolean }) {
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
            .filter(([href]) => (href !== '/sources' || user?.admin) && (path !== '/' || !['/about', '/sources'].includes(href)))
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
                {path === '/' ? 'Создать аккаунт' : 'Регистрация'}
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
            <strong className="dropdown-title">Уведомления</strong>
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
            <strong className="dropdown-title">{user.name}</strong>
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
            {user.admin && <a href="#/admin"><Icon name="tune" />Админка</a>}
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

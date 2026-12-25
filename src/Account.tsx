import { useState, type FormEvent, type ReactNode } from 'react'
import { Icon, sky, useSession } from './shared'
import './account.css'

function Password({
  label,
  current = false,
  name = 'password',
}: {
  label: string
  current?: boolean
  name?: 'password' | 'currentPassword'
}) {
  const [shown, setShown] = useState(false)
  return (
    <div className="account-password">
      <label>
        {label}
        <input
          type={shown ? 'text' : 'password'}
          name={name}
          required
          minLength={10}
          maxLength={128}
          autoComplete={current ? 'current-password' : 'new-password'}
          placeholder={current ? 'Введите пароль' : 'От 10 до 128 символов'}
        />
      </label>
      <button
        type="button"
        aria-label={(shown ? 'Скрыть' : 'Показать') + ' — ' + label}
        aria-pressed={shown}
        onClick={() => setShown(!shown)}
      >
        {shown ? 'Скрыть' : 'Показать'}
      </button>
    </div>
  )
}

type AuthAction = '/login' | '/register' | '/recover'
type Action = AuthAction | '/profile' | '/password' | '/recovery-code'

function AccountForm({
  action,
  label,
  next,
  children,
}: {
  action: Action
  label: string
  next?: string
  children: ReactNode
}) {
  const { user, mutate } = useSession()
  const [issued, setIssued] = useState<{ code: string; issuedAt: number } | null>(null)
  const generating = action === '/recovery-code'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const isAuth = !!next

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const data: Record<string, string> = {}
    for (const [key, value] of new FormData(form)) {
      data[key] = key === 'password' || key === 'currentPassword' ? String(value) : String(value).trim()
    }
    if ('name' in data && data.name.length < 2) {
      setError('Укажите имя длиной не менее двух символов.')
      return
    }
    setBusy(true)
    setError('')
    setSuccess(false)
    try {
      await mutate(action, data, (code, issuedAt) => setIssued({ code, issuedAt }))
      if (next) {
        window.location.hash = next
        return
      }
      if (action === '/password' || generating) form.reset()
      setSuccess(true)
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Не удалось сохранить данные. Повторите попытку.',
      )
    } finally {
      setBusy(false)
    }
  }

  if (generating && issued && issued.issuedAt === user?.recoveryIssuedAt) {
    return (
      <div className="recovery-output" role="status">
        <p>Сохраните код в менеджере паролей. После закрытия мы больше его не покажем.</p>
        <code>{issued.code}</code>
        <button className="secondary" type="button" onClick={() => setIssued(null)}>
          Код сохранён
        </button>
      </div>
    )
  }

  return (
    <form
      className="account-form"
      data-action={action}
      onSubmit={submit}
      aria-busy={busy}
      onInput={() => {
        setError('')
        setSuccess(false)
      }}
    >
      <fieldset disabled={busy}>{children}</fieldset>
      {error && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}
      <div className="account-submit">
        <button
          className={isAuth || action === '/profile' ? 'primary' : 'secondary'}
          type="submit"
          disabled={busy}
        >
          {busy ? 'Подождите…' : label}
          {isAuth && <Icon name="arrow_forward" size={21} />}
        </button>
        {success && !generating && (
          <p role="status">
            <Icon name="check" size={19} />
            {action === '/profile' ? 'Данные сохранены' : 'Пароль изменён'}
          </p>
        )}
      </div>
    </form>
  )
}

export function Auth({ action, next }: { action: AuthAction; next: string }) {
  const register = action === '/register'
  const recover = action === '/recover'
  const params = '?next=' + encodeURIComponent(next)
  const switchUrl = (action === '/login' ? '#/register' : '#/login') + params
  return (
    <main className="container auth-shell">
      <div className="auth-panel">
        <div className="auth-art" aria-hidden="true">
          <img src={sky} alt="" />
          <p>
            Финансирование<em>для бизнеса</em>
          </p>
        </div>
        <div className="auth-content">
          <h1>{recover ? 'Новый пароль' : register ? 'Регистрация' : 'Вход в аккаунт'}</h1>
          <p className="auth-intro">
            {recover
              ? 'Введите почту и одноразовый код, который вы сохранили в разделе «Безопасность» личного кабинета.'
              : register
                ? 'Создайте аккаунт для работы с заявками и избранным.'
                : 'Войдите, чтобы открыть свои заявки и избранное.'}
          </p>
          <AccountForm
            key={action}
            action={action}
            label={recover ? 'Сменить пароль и войти' : register ? 'Зарегистрироваться' : 'Войти'}
            next={next}
          >
            {register && (
              <label>
                Имя и фамилия
                <input
                  name="name"
                  autoComplete="name"
                  minLength={2}
                  maxLength={80}
                  required
                  placeholder="Как к вам обращаться?"
                />
              </label>
            )}
            <label>
              Электронная почта
              <input
                name="email"
                type="email"
                autoComplete="username"
                spellCheck={false}
                autoCapitalize="none"
                maxLength={254}
                required
                placeholder="name@example.ru"
              />
            </label>
            {recover && (
              <label>
                Код восстановления
                <input
                  name="code"
                  autoComplete="one-time-code"
                  spellCheck={false}
                  required
                  minLength={32}
                  maxLength={64}
                  placeholder="Введите сохранённый код"
                />
              </label>
            )}
            <Password label={recover ? 'Новый пароль' : 'Пароль'} current={action === '/login'} />
            {action === '/login' && (
              <a className="forgot-link" href={'#/recover' + params}>
                Забыли пароль?
              </a>
            )}
          </AccountForm>
          <p className="auth-switch">
            {recover ? '' : register ? 'Уже есть аккаунт? ' : 'Нет аккаунта? '}
            <a href={switchUrl}>
              {recover ? 'Вернуться ко входу' : register ? 'Войти' : 'Зарегистрироваться'}
            </a>
          </p>
        </div>
      </div>
    </main>
  )
}

export function Account() {
  const { user, applications, saved, booking, logout } = useSession()
  const [signingOut, setSigningOut] = useState(false)
  const [openRecovery, setOpenRecovery] = useState(false)
  const [error, setError] = useState('')
  if (!user) return null
  const initials = user.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join('')
    .toUpperCase()

  async function signOut() {
    setSigningOut(true)
    setError('')
    try {
      await logout()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось выйти. Повторите попытку.')
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <main className="container account" key={user.id}>
      <div className="account-heading">
        <h1>Личный кабинет</h1>
        <button className="account-logout" onClick={signOut} disabled={signingOut}>
          {signingOut ? 'Выходим…' : 'Выйти'}
        </button>
      </div>
      {error && (
        <p role="alert" className="account-error">
          {error}
        </p>
      )}
      <section className="account-banner">
        <img src={sky} alt="" />
        <span className="account-initials" aria-hidden="true">
          {initials}
        </span>
        <div>
          <h2>{user.name}</h2>
          <p>{[user.company, user.region].filter(Boolean).join(' · ') || user.email}</p>
        </div>
      </section>
      <nav className="account-links" aria-label="Разделы личного кабинета">
        <a href="#/applications">
          <span>
            <Icon name="assignment" size={25} />
          </span>
          <strong>Мои заявки</strong>
          <b>{applications.length}</b>
          <Icon name="arrow_forward" size={22} />
        </a>
        <a href="#/catalog?saved=1">
          <span>
            <Icon name="bookmark" size={25} />
          </span>
          <strong>Избранное</strong>
          <b>{saved.length}</b>
          <Icon name="arrow_forward" size={22} />
        </a>
        <a href={booking ? '#/confirmation' : '#/sources'}>
          <span>
            <Icon name={booking ? 'videocam' : 'schedule'} size={26} />
          </span>
          <strong>
            {booking ? 'Консультация' : 'Источники'}
            <small>
              {booking ? booking.day + ' января в ' + booking.time + ' мск' : 'Обновление каталога'}
            </small>
          </strong>
          <Icon name="arrow_forward" size={22} />
        </a>
      </nav>
      <div className="account-settings">
        <section>
          <h2>Данные профиля</h2>
          <AccountForm action="/profile" label="Сохранить изменения">
            <label>
              Имя и фамилия
              <input
                name="name"
                defaultValue={user.name}
                required
                minLength={2}
                maxLength={80}
                autoComplete="name"
              />
            </label>
            <label>
              Электронная почта
              <input type="email" value={user.email} readOnly autoComplete="email" />
            </label>
            <label>
              Компания
              <input
                name="company"
                defaultValue={user.company}
                maxLength={120}
                autoComplete="organization"
                placeholder="Название компании"
              />
            </label>
            <label>
              Регион
              <input
                name="region"
                defaultValue={user.region}
                maxLength={80}
                autoComplete="address-level1"
                placeholder="Регион бизнеса"
              />
            </label>
          </AccountForm>
        </section>
        <section>
          <h2>Безопасность</h2>
          <AccountForm action="/password" label="Изменить пароль">
            <Password label="Текущий пароль" name="currentPassword" current />
            <Password label="Новый пароль" />
            {user.recoveryIssuedAt && (
              <small className="recovery-hint">
                После смены пароля код восстановления перестанет действовать.
              </small>
            )}
          </AccountForm>
          <details
            className="recovery-panel"
            onToggle={(event) => setOpenRecovery(event.currentTarget.open)}
          >
            <summary>Код восстановления</summary>
            <p>
              {user.recoveryIssuedAt
                ? 'Код уже создан. Если вы его потеряли, создайте новый. Он заменит предыдущий.'
                : 'Создайте одноразовый код заранее. Он пригодится для входа, если вы забудете пароль.'}
            </p>
            {openRecovery && (
              <AccountForm
                action="/recovery-code"
                label={user.recoveryIssuedAt ? 'Заменить код' : 'Создать код'}
              >
                <Password label="Текущий пароль" name="currentPassword" current />
              </AccountForm>
            )}
          </details>
        </section>
      </div>
    </main>
  )
}

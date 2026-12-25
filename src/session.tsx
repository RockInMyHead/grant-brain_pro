import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from 'react'
import { navigate, readRoute } from './routes'

export type Slot = { day: number; time: string }
export type Application = {
  id: number
  programId: string
  title: string
  description: string
  amount: number
  status: 'draft' | 'review'
  updatedAt: string
}
type State = {
  user: {
    id: number
    email: string
    name: string
    company: string
    region: string
    recoveryIssuedAt: number | null
    admin?: boolean
    dashboardAdmin?: boolean
  } | null
  pendingVerification?: string | null
  saved: string[]
  applications: Application[]
  busySlots: Slot[]
  booking: Slot | null
  notices: { id: number; message: string; path: string; seen: number }[]
}
type Session = State & {
  refresh: () => Promise<void>
  mutate: (
    path: string,
    body?: unknown,
    onCode?: (code: string, issuedAt: number) => void,
  ) => Promise<State>
  toggle: (id: string) => void
  markRead: () => void
  logout: () => Promise<void>
}
const guest: State = {
  user: null,
  saved: [],
  pendingVerification: null,
  booking: null,
  busySlots: [],
  applications: [],
  notices: [],
}
const SessionContext = createContext<Session | null>(null)
const offline = 'Нет связи с сервером. Проверьте подключение и повторите попытку.'

class RequestError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}
async function request(
  path: string,
  body?: unknown,
  id?: number,
): Promise<State & { recoveryCode?: string }> {
  let response
  try {
    response = await fetch('/api' + path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Grantbrain': '1',
        'X-Account-Id': id ? String(id) : '',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(30000),
      body: JSON.stringify(body),
    })
  } catch {
    throw new Error(offline)
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || !data || !('user' in data))
    throw new RequestError(data?.error || offline, response.status)
  return data
}

export function loginRoute(next: string) {
  return '#/login?next=' + encodeURIComponent(next)
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State | null>(import.meta.env.SSR ? guest : null)
  const [warning, setWarning] = useState('')
  const [initialError, setInitialError] = useState(false)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const pendingFavorite = useRef<string | null>(null)
  const channel = useRef<BroadcastChannel | null>(null)
  const current = useRef<State>(guest)

  function accept(next: State) {
    current.current = next
    setState(next)
  }
  // Serialize writes and session reads so an older response cannot replace newer account data.
  const enqueue = useCallback(<T,>(task: () => Promise<T>) => {
    const job = queue.current.then(task)
    queue.current = job.catch(() => {})
    return job
  }, [])
  const refresh = useCallback(
    () =>
      enqueue(async () => {
        try {
          const next = await request('/session')
          if (!next.user && current.current.pendingVerification)
            next.pendingVerification = current.current.pendingVerification
          accept(next)
          setInitialError(false)
        } catch (e) {
          setInitialError(true)
          throw e
        }
      }),
    [enqueue],
  )
  useEffect(() => {
    const sync = () => {
      void refresh().catch(() => setWarning(offline))
    }
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel('grantbrain-sync')
      channel.current.onmessage = sync
    }
    sync()
    window.addEventListener('focus', sync)
    window.addEventListener('pageshow', sync)
    return () => {
      channel.current?.close()
      window.removeEventListener('focus', sync)
      window.removeEventListener('pageshow', sync)
    }
  }, [refresh])
  useEffect(() => {
    if (!warning) return
    const timer = setTimeout(() => setWarning(''), 5500)
    return () => clearTimeout(timer)
  }, [warning])
  const mutate = useCallback(
    (path: string, body: unknown = {}, onCode?: (code: string, issuedAt: number) => void) => {
      const owner = current.current.user?.id
      return enqueue(async () => {
        try {
          const { recoveryCode, ...next } = await request(path, body, owner)
          if (recoveryCode && next.user?.recoveryIssuedAt)
            onCode?.(recoveryCode, next.user.recoveryIssuedAt)
          accept(next)
          setWarning('')
          if (path === '/register' || path === '/login' || path === '/recover') {
            const id = pendingFavorite.current
            pendingFavorite.current = null
            if (id && next.user && !next.saved.includes(id)) {
              try {
                accept(await request('/favorites', { programId: id, saved: true }, next.user?.id))
              } catch {
                setWarning('Не удалось сохранить программу. Повторите попытку.')
              }
            }
          }
          channel.current?.postMessage('refresh')
          return current.current
        } catch (e) {
          if (e instanceof RequestError && e.status === 401 && path !== '/login') accept(guest)
          throw e
        }
      })
    },
    [enqueue],
  )

  const toggle = (id: string) => {
    if (!current.current.user) {
      pendingFavorite.current = id
      navigate(loginRoute(readRoute()).slice(1))
      return
    }
    void mutate('/favorites', { programId: id, saved: !current.current.saved.includes(id) }).catch(
      (e) => setWarning(e.message),
    )
  }
  const markRead = () => {
    if (current.current.notices.some((n) => !n.seen))
      void mutate('/notices/read').catch((e) => setWarning(e.message))
  }
  const logout = async () => {
    await mutate('/logout')
    navigate('/')
  }
  useEffect(() => {
    const clearIntent = () => {
      if (!/^#\/(register|login|recover|verify)(\?|$)/.test(location.hash)) pendingFavorite.current = null
    }
    window.addEventListener('hashchange', clearIntent)
    window.addEventListener('popstate', clearIntent)
    return () => {
      window.removeEventListener('hashchange', clearIntent)
      window.removeEventListener('popstate', clearIntent)
    }
  }, [])
  if (!state && document.getElementById('initial-page')) {
    return initialError ? <div role="alert" className="session-warning">
      {offline} <button onClick={() => void refresh().catch(() => {})}>Повторить</button>
    </div> : null
  }
  if (!state)
    return (
      <main className="session-splash" role="status">
        <strong>Grantbrain</strong>
        {initialError ? (
          <>
            <p>{offline}</p>
            <button className="primary" onClick={() => void refresh().catch(() => {})}>
              Повторить
            </button>
          </>
        ) : (
          <p>Загрузка…</p>
        )}
      </main>
    )
  return (
    <SessionContext.Provider value={{ ...state, refresh, mutate, toggle, markRead, logout }}>
      <div key={state.user?.id ?? 'guest'}>{children}</div>
      {warning && (
        <div className="session-warning" role="alert">
          {warning}
        </div>
      )}
    </SessionContext.Provider>
  )
}

export function useSession() {
  const ctx = useContext(SessionContext)
  if (!ctx) throw new Error('SessionProvider is missing')
  return ctx
}
export function useSaved() {
  return useSession().saved
}

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

export const types = ['Грант', 'Субсидия', 'Займ', 'Акселератор', 'Поддержка']
export const states = {
  open: 'Идёт приём',
  upcoming: 'Набор объявлен',
  unknown: 'Уточните приём',
  closed: 'Приём завершён',
  stale: 'Данные устарели',
  archived: 'В архиве',
}
export type Status = keyof typeof states
type RecordData = {
  id: string
  title: string
  type: string
  region: string | null
  regions: string[]
  source: string
  sourceUrl?: string
  url: string
  max: number | null
  deadline: string | null
  start: string | null
  period: string | null
  status: Status
  deadlineAt: string | null
  description: string | null
  checked: string
  updated: string
  asOf: string | null
  evidence: string
  indexSummary?: string
  official?: { source: string; url: string; checked: string }
  details?: {
    asOf: string | null
    overview: string | null
    operator: string | null
    eligibility: string | null
    terms?: string | null
    uses: string | null
    documents?: string | null
    form?: string
    frequency?: string
    procedure?: string
    regulation?: string
    level?: string
    inactive?: boolean
    conflict?: boolean
    contact?: string
    pastEvent?: { start: string; end: string }
    reference?: { url: string; checked: string; kind: string }
    stages: { name: string; amount: number | null; description: string | null }[]
    links: { label: string; url: string }[]
    source: string
    url: string
    checked: string
  }
}
export type Program = Omit<RecordData, 'region' | 'description' | 'sourceUrl'> & {
  region: string
  description: string
  sourceUrl: string
  index: number
  amount: string
  statusText: string
  dateLabel: string
  secondary: boolean
  sourceName: string
}
type Feed = {
  id: string
  name: string
  url: string
  result: string
  message: string | null
  checked: string | null
  nextDue: string | null
  successful: string | null
  secondary: number
  asOf: string | null
  total: number
}
type Region = {
  name: string
  count: number | null
  checked: string
  url: string
  error: string | null
  operators: number
  operatorsChecked: number
  operatorsReachable: number
}
type Run = {
  id: number
  source: string
  started: string
  result: string
  seen: number
  added: number
  changed: number
  removed: number
  message: string | null
}
export type CatalogState = { programs: Program[]; feeds: Feed[]; regions: Region[]; runs: Run[] }
const CatalogContext = createContext<CatalogState | null>(null)
export const formatTime = (value?: string | null) =>
  value
    ? new Date(value).toLocaleString('ru-RU', {
        timeZone: 'Europe/Moscow',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        ...(value.length > 10 ? { hour: '2-digit', minute: '2-digit' } : {}),
      })
    : '—'
const price = (n: number) =>
  n % 1e9 === 0
    ? n / 1e9 + ' млрд'
    : n % 1e6 === 0
      ? n / 1e6 + ' млн'
      : n % 1e3 === 0
        ? n / 1e3 + ' тыс.'
        : n.toLocaleString('ru-RU')
export function isWebAddress(value?: string): value is string {
  if (!value) return false
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  } catch {
    return false
  }
}

export function offerLabel(p: Program) {
  if (p.amount) return p.amount
  if (p.details?.stages.some(s => s.amount)) return 'По этапам'
  if (p.type === 'Акселератор') return 'Акселерация'
  const form = p.details?.form
  if (form?.startsWith('Консультационная')) return 'Консультации'
  if (form?.startsWith('Образовательная')) return 'Обучение'
  if (form?.startsWith('Регуляторная')) return 'Льгота'
  if (form?.startsWith('Имущественная')) return 'Имущество'
  if (form?.includes('внешнеэкономической')) return 'Внешняя торговля'
  if (p.details?.terms) return 'По условиям программы'
  return form || p.type
}

function convert(p: RecordData, feed?: Feed): Program {
  const region = p.region || p.regions.join(', ') || 'Регион не указан'
  const amount = p.max ? 'до ' + price(p.max) + ' ₽' : ''
  const index = [0, 1, 2, 0, 1][types.indexOf(p.type)] ?? 1
  return {
    ...p,
    index,
    amount,
    region,
    description: p.details?.overview || p.details?.terms || p.details?.uses || p.details?.eligibility || p.description || '',
    sourceUrl: [p.sourceUrl, feed?.url, p.url].find(isWebAddress) ?? p.url,
    official: p.official && isWebAddress(p.official.url) ? p.official : undefined,
    details: p.details && isWebAddress(p.details.url) ? {
      ...p.details,
      links: p.details.links.filter(link => isWebAddress(link.url)),
    } : undefined,
    secondary: !!feed?.secondary,
    sourceName: feed?.name ?? '',
    statusText: p.details?.inactive && p.status === 'unknown' ? 'Неактивна в ГИСП'
      : p.status === 'unknown' && p.details?.pastEvent ? 'Новый отбор не подтверждён'
      : states[p.status],
    dateLabel: p.deadline ? (p.status === 'closed' ? 'По ' : 'До ') + formatTime(p.deadline)
      : p.period || (p.details?.frequency ? 'Периодичность — ' + p.details.frequency
        : p.details?.pastEvent || p.details?.inactive ? '' : 'Даты приёма не подтверждены'),
  }
}
const order: Status[] = ['open', 'upcoming', 'unknown', 'closed', 'stale', 'archived']
type Snapshot = Omit<CatalogState, 'programs'> & { items: RecordData[] }

// Both HTML and the interactive application derive the same order and labels from the registry.
export function prepareCatalog({ items, feeds, regions, runs }: Snapshot): CatalogState {
  const names = new Map(feeds.map((f) => [f.id, f]))
  const programs = items.filter(p => isWebAddress(p.url)).map(p => convert(p, names.get(p.source)))
  programs.sort(
    (a, b) =>
      order.indexOf(a.status) - order.indexOf(b.status) ||
      Number(a.secondary) - Number(b.secondary) ||
      (a.deadline || 'z').localeCompare(b.deadline || 'z') ||
      Number(!!b.max) - Number(!!a.max) ||
      a.title.length - b.title.length,
  )
  return { programs, feeds, regions: regions.sort((a, b) => a.name.localeCompare(b.name, 'ru')), runs }
}

export function CatalogProvider({ children, initial }: { children: ReactNode; initial?: CatalogState }) {
  const [data, setData] = useState<CatalogState | null>(initial ?? null),
    [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true,
      pending = false,
      stamp = 0
    async function read() {
      if (pending || (document.hidden && stamp)) return
      pending = true
      try {
        const response = await fetch('/api/catalog', {
          cache: 'no-store',
          signal: AbortSignal.timeout(20000),
        })
        if (!response.ok) throw Error()
        const snapshot = await response.json()
        if (active) {
          setData(prepareCatalog(snapshot))
          setFailed(false)
        }
        stamp = Date.now()
      } catch {
        if (active) setFailed(true)
      } finally {
        pending = false
      }
    }
    void read()
    const refresh = () => {
      if (Date.now() - stamp > 45000) void read()
    }
    const timer = setInterval(refresh, 60000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  if (!data && document.getElementById('initial-page')) {
    return failed ? <div role="alert" className="session-warning">
      Не удалось обновить каталог. <button onClick={() => location.reload()}>Повторить</button>
    </div> : null
  }
  if (!data)
    return (
      <main className="session-splash">
        <strong>Grantbrain</strong>
        {failed ? (
          <>
            <p>Не удалось загрузить реестр.</p>
            <button onClick={() => location.reload()} className="primary">
              Повторить
            </button>
          </>
        ) : (
          <p>Загружаем программы…</p>
        )}
      </main>
    )
  return (
    <CatalogContext.Provider value={data}>
      {failed && <div className="session-warning">Обновление не удалось. Сведения могут устареть.</div>}
      {children}
    </CatalogContext.Provider>
  )
}
export function useCatalog() {
  const value = useContext(CatalogContext)
  if (!value) throw Error('CatalogProvider missing')
  return value
}

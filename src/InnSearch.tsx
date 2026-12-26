import { useEffect, useRef, useState, type FormEvent } from 'react'
import { innError } from '../shared/inn'
import { parseInnInput, takeInn } from './inn-intent'
import { navigate } from './routes'
import { Home } from './Home'
import { CatalogRow, countLabel, listedStatuses } from './Catalog'
import { Icon, useCatalog } from './shared'
import map from './assets/journal/kak-nayti-podderzhku.webp'
import './inn.css'

const sizes = {
  micro: 'Микропредприятие', small: 'Малое предприятие', medium: 'Среднее предприятие',
  none: 'Нет в реестре МСП',
}
type Result = {
  source: 'rmsp' | 'pb'
  checkedAt: string
  profile: {
    name: string
    region: string | null
    okved: string | null
    activity: string | null
    msp: keyof typeof sizes | null
    type: 'company' | 'ip'
  }
  matches: { id: string; reasons: string[]; checks: string[] }[]
}
const sources = {
  rmsp: ['Реестр МСП ФНС', 'https://rmsp.nalog.ru/'],
  pb: ['ФНС «Прозрачный бизнес»', 'https://pb.nalog.ru/'],
}
const unavailable = 'Не удалось получить ответ. Проверьте соединение и повторите поиск.'

function Selection({ result, suffix, reset }: { result: Result; suffix: string; reset: () => void }) {
  const { programs } = useCatalog()
  const { profile, matches } = result
  const [source, url] = sources[result.source]
  const [limit, setLimit] = useState(6)
  const current = new Map(programs.filter(p => listedStatuses.includes(p.status)).map(p => [p.id, p]))
  const cards = matches.flatMap(match => {
    const program = current.get(match.id)
    return program ? [{ program, match }] : []
  })
  const top = useRef<HTMLHeadingElement>(null)
  useEffect(() => { top.current?.focus() }, [])
  const regionLink = profile.region && programs.some(p => p.regions.includes(profile.region!))
    ? '/catalog?' + new URLSearchParams({ region: profile.region }) : '/catalog'
  return (
    <main className="container catalog inn-results">
      <header className="inn-top">
        <h1 ref={top} tabIndex={-1}>Подбор по ИНН</h1>
        <button className="secondary" onClick={reset}><Icon name="search" size={18} />Другой ИНН</button>
      </header>
      <section className="inn-profile">
        <div>
          <span>{profile.type === 'company' ? 'Юридическое лицо' : 'ИП'} · ИНН •••• {suffix}</span>
          <h2>{profile.name}</h2>
          <a href={url} target="_blank" rel="noopener noreferrer">{source}<Icon name="arrow_forward" size={17} /></a>
          <time dateTime={result.checkedAt}>{new Date(result.checkedAt).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' })}</time>
        </div>
        <dl>
          <div><dt>Регион</dt><dd>{profile.region || 'Не указан, показываем федеральные программы'}</dd></div>
          <div><dt>Категория МСП</dt><dd>{profile.msp ? sizes[profile.msp] : 'Нет сведений'}</dd></div>
          <div><dt>Основной ОКВЭД</dt><dd>{profile.okved || 'Нет сведений'}{profile.activity && ' · ' + profile.activity}</dd></div>
        </dl>
      </section>
      <h3 aria-live="polite">{cards.length ? countLabel(cards.length) : 'Подходящих программ пока нет'}</h3>
      {cards.length ? <>
        <p>Сначала показываем наиболее близкие совпадения. Уточните сроки и полные условия участия у организатора.</p>
        {cards.slice(0, limit).map(({ program, match }, i) =>
          <CatalogRow key={program.id} program={program} match={match} lazy={i > 1} />)}
        {cards.length > limit && <button className="secondary inn-more" onClick={() => setLimit(limit + 6)}>
          Показать ещё {Math.min(cards.length - limit, 6)} <Icon name="keyboard_arrow_down" />
        </button>}
      </> : <p>Сейчас в каталоге нет совпадений с доступными данными о бизнесе. Попробуйте поиск по задаче или дополнительному виду деятельности.</p>}
      <a className="inn-catalog" href={regionLink}>
        {regionLink === '/catalog' ? 'Перейти в каталог' : 'Все программы региона'} <Icon name="arrow_forward" size={19} />
      </a>
    </main>
  )
}

type Match = { result: Result; suffix: string }

function InnForm({ home, onMatch }: { home: boolean; onMatch: (match: Match) => void }) {
  const [value, setValue] = useState(takeInn)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (request.current) return
    const inn = parseInnInput(value)
    const issue = innError(inn)
    if (issue) {
      setError(issue)
      input.current?.focus()
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/support/by-inn', {
        method: 'POST', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Grantbrain': '1' },
        body: JSON.stringify({ inn }), signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      })
      const data = await response.json()
      if (controller.signal.aborted) return
      if (!response.ok) setError(data.error || unavailable)
      else onMatch({ result: data, suffix: inn.slice(-4) })
    } catch {
      if (!controller.signal.aborted) setError(unavailable)
    } finally {
      request.current = null
      setBusy(false)
    }
  }

  const invalid = !!error && !!innError(parseInnInput(value))
  return (
    <form className="inn-form" onSubmit={submit} autoComplete="off" aria-busy={busy}>
      <div className="inn-entry">
        {home && <Icon name="assignment" size={26} />}
        <div className="inn-field">
          <label htmlFor="business-inn">ИНН компании или ИП</label>
          <input id="business-inn" inputMode="numeric" enterKeyHint="search" autoComplete="off" placeholder="10 или 12 цифр"
            ref={input} maxLength={30} value={value} readOnly={busy} disabled={import.meta.env.SSR}
            aria-invalid={invalid} aria-describedby={error ? 'inn-error inn-privacy' : 'inn-privacy'}
            onChange={event => { setValue(event.target.value); setError('') }} />
        </div>
        <button className="primary" type="submit" disabled={busy || import.meta.env.SSR}>
          {busy ? 'Проверяем в ФНС…' : <>{home ? 'Подобрать программы' : 'Подобрать'} <Icon name="arrow_forward" size={20} /></>}
        </button>
      </div>
      {error && <p role="alert" id="inn-error">{error} {!invalid && !home && <a href="/catalog">Перейти в каталог</a>}</p>}
      <noscript>Включите JavaScript для подбора или <a href="/catalog">откройте каталог</a>.</noscript>
      <p id="inn-privacy">Отправим ИНН в ФНС только для подбора. Grantbrain не сохраняет номер.</p>
    </form>
  )
}

// Both routes render the same parent. Only the response and masked suffix survive the transition.
export function InnSearch({ home = false }: { home?: boolean }) {
  const [match, setMatch] = useState<Match | null>(null)
  useEffect(() => { if (home) setMatch(null) }, [home])

  if (!home && match) return <Selection {...match} reset={() => {
    setMatch(null)
    requestAnimationFrame(() => document.getElementById('business-inn')?.focus())
  }} />

  const form = <InnForm home={home} onMatch={data => {
    setMatch(data)
    if (home) navigate('/podbor')
    window.scrollTo(0, 0)
  }} />
  if (home) return <Home>{form}</Home>

  return (
    <main className="container inn-search">
      <section className="inn-hero">
        <img src={map} alt="" width={1440} height={810} fetchPriority="high" />
        <div className="inn-copy">
          <h1>Подбор поддержки <em>по ИНН</em></h1>
          <p>Найдём программы для вашего бизнеса по региону, виду деятельности и категории МСП.</p>
          {form}
        </div>
      </section>
      <section className="inn-guide">
        <div>
          <h2>Как работает подбор</h2>
          <p>Сначала проверяем <a target="_blank" rel="noopener noreferrer" href={sources.rmsp[1]}>реестр МСП</a>. Если данных нет, обращаемся к сервису <a target="_blank" rel="noopener noreferrer" href={sources.pb[1]}>«Прозрачный бизнес»</a>. Сравниваем сведения о компании или ИП с условиями федеральных и региональных программ.</p>
          <a href="/journal/podbor-po-inn">Разбор на примере пекарни <Icon name="arrow_forward" size={17} /></a>
        </div>
        <div>
          <h3>Что ещё нужно проверить</h3>
          <p>По ИНН нельзя определить цель проекта и сумму собственных вложений. В каждой рекомендации укажем, что совпало и какие требования стоит уточнить у организатора.</p>
          <a href="/journal/pravila-otbora">Как проверить условия отбора <Icon name="arrow_forward" size={17} /></a>
        </div>
      </section>
    </main>
  )
}

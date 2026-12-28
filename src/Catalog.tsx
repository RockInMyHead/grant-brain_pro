import { offerLabel } from './registry'
import { useEffect, useState } from 'react'
import {
  Bookmark,
  Icon,
  useCatalog,
  states,
  types as typeNames,
  type CatalogState,
  type Program,
  type Status,
  formatTime,
} from './shared'
import { programArt } from './program-art'
import { offerInnSearch } from './inn-intent'
import { navigate } from './routes'
import './catalog.css'

const programIllustrations = import.meta.glob<string>('./assets/support/*.webp', {
  eager: true,
  import: 'default',
  query: '?url',
})

export const types = ['Гранты', 'Субсидии', 'Займы и кредиты', 'Акселераторы', 'Другие меры']
const statuses = Object.keys(states) as Status[]
export const listedStatuses: Status[] = ['open', 'upcoming', 'unknown']
export const pageSize = 18

function catalogHeading(query: URLSearchParams, region: string | null) {
  if (query.get('saved') === '1') return 'Избранное'
  const kinds = query.getAll('kind')
  const kind = kinds.length === 1 ? types.find((_, i) => String(i) === kinds[0]) : undefined
  const heading = kind ? kind + ' для бизнеса' : 'Каталог программ поддержки'
  return region ? heading + ' — ' + region : heading
}

function catalogHref(query: URLSearchParams) {
  const search = query.toString()
  return '/catalog' + (search ? '?' + search : '')
}

function CatalogBrowse({ regions }: { regions: string[] }) {
  return (
    <section className="catalog-browse" aria-labelledby="catalog-browse-title">
      <h3 id="catalog-browse-title">Программы по видам поддержки и регионам</h3>
      <nav aria-label="Виды поддержки">
        {types.map((type, i) => (
          <a key={type} href={'/catalog?kind=' + i}>{type}</a>
        ))}
      </nav>
      <details>
        <summary>Регионы</summary>
        <nav aria-label="Программы поддержки по регионам">
          {regions.map((name) => (
            <a key={name} href={'/catalog?' + new URLSearchParams({ region: name })}>{name}</a>
          ))}
        </nav>
      </details>
    </section>
  )
}

const sortOptions = [
  'По актуальности',
  'Сначала ближайшие',
  'По убыванию суммы',
  'По возрастанию суммы',
]

function tokens(text: string) {
  return (
    text
      .toLowerCase()
      .replaceAll('ё', 'е')
      .match(/[а-яa-z0-9]+/g) ?? []
  )
}

function searchPrograms(text: string, programs: Program[]) {
  const words = tokens(text).filter(
    (word) =>
      !/^(я|на|и|или|для|в|из|с|по|у|мне|мой|нужны|нужен|нужна|хочу|деньги|проект|бизнес|финансирование)$/.test(
        word,
      ),
  )
  if (!words.length) return programs
  // Prefer terms from the name and synonyms to incidental mentions in descriptions.
  const scores = programs.map((p) => {
    const primary = tokens([p.title, p.type, types[typeNames.indexOf(p.type)], p.sourceName].join(' '))
    const secondary = tokens([p.description, p.region, p.amount, p.evidence].join(' '))
    return words.reduce((score, word) => {
      const match = (field: string) =>
        word.length <= 2 ? word === field : field.startsWith(word.slice(0, 5))
      return score + (primary.some(match) ? 2 : secondary.some(match) ? 1 : 0)
    }, 0)
  })
  return programs
    .map((program, i) => ({ program, score: scores[i] }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.program)
}

export function countLabel(count: number) {
  const form = new Intl.PluralRules('ru').select(count)
  return (
    count.toLocaleString('ru-RU') +
    (form === 'one' ? ' программа' : form === 'few' ? ' программы' : ' программ')
  )
}

function Select({
  label,
  name,
  choices,
  value,
  onChange,
}: {
  label: string
  name?: string
  choices: string[]
  value: number
  onChange: (index: number) => void
}) {
  return (
    <label className="catalog-select">
      <span aria-hidden="true">{choices[value]}</span>
      <Icon name="keyboard_arrow_down" size={19} />
      <select
        aria-label={label}
        name={name}
        value={name ? (value ? choices[value] : '') : value}
        onChange={(event) => onChange(event.target.selectedIndex)}
      >
        {choices.map((choice, i) => (
          <option key={choice} value={name ? (i ? choice : '') : i}>
            {choice}
          </option>
        ))}
      </select>
    </label>
  )
}

function CheckGroup({
  label,
  choices,
  selected,
  onChange,
}: {
  label: string
  choices: string[]
  selected: string[]
  onChange: (next: string[]) => void
}) {
  return (
    <fieldset className="catalog-group">
      <legend>{label}</legend>
      {choices.map((choice, i) => {
        const id = String(i)
        return (
          <label key={choice}>
            <input
              type="checkbox"
              checked={selected.includes(id)}
              onChange={(event) =>
                onChange(
                  event.target.checked ? [...selected, id] : selected.filter((val) => val !== id),
                )
              }
            />
            <span>
              <Icon name="check" size={16} />
            </span>
            {choice}
          </label>
        )
      })}
    </fieldset>
  )
}

export function CatalogRow({ program: p, lazy, match }: {
  program: Program
  lazy: boolean
  match?: { reasons: string[]; checks: string[] }
}) {
  const illustration = programIllustrations[`./assets/support/${programArt(p)}.webp`]
  return (
    <article className="catalog-row" aria-labelledby={'program-' + p.id}>
      <div className="catalog-art" aria-hidden="true">
        <img src={illustration} loading={lazy ? 'lazy' : 'eager'} alt="" decoding="async" draggable={false} />
      </div>
      <div className="catalog-summary">
        <div className="catalog-tags">
          <span className={'catalog-kind kind-' + p.index}>{p.type}</span>
          <span>
            <Icon name="location_on" size={17} />
            {p.region}
          </span>
        </div>
        <a className="catalog-name" id={'program-' + p.id} href={'/program/' + p.id}
          target={match ? '_blank' : undefined} rel={match ? 'noopener' : undefined}>{p.title}</a>
        {match ? (
          <div className="inn-reasons">
            <strong>Почему в подборке</strong>
            <ul>{match.reasons.map(reason => <li key={reason}><Icon name="check" size={17} />{reason}</li>)}</ul>
            {match.checks.length > 0 && <div>{match.checks.join(' ')}</div>}
          </div>
        ) : p.description && <p>{p.description.length > 225 ? p.description.slice(0, 222).replace(/\s+\S*$/, '') + '…' : p.description}</p>}
        <div className="catalog-origin">
          {p.details?.reference
            ? <>{p.details.reference.kind === 'gisp' ? 'ГИСП' : 'Данные организатора'} · <time dateTime={p.details.reference.checked}>{formatTime(p.details.reference.checked.slice(0, 10))}</time></>
            : <>{p.sourceName} · <time dateTime={p.asOf ?? p.checked}>{formatTime(p.asOf ?? p.checked.slice(0, 10))}</time></>}
        </div>
        <div className="catalog-date">
          <Icon name="calendar_month" size={18} />
          <span data-state={p.status}>{p.statusText}</span>
          {!p.deadline && p.details?.frequency && !p.period && <> · {p.details.frequency}</>}
          {p.deadline && <> · <time dateTime={p.deadlineAt || p.deadline}>{p.dateLabel}</time></>}
        </div>
      </div>
      <div className="catalog-offer">
        <div>
          <strong className={!p.max ? 'amount-missing' : ''}>{offerLabel(p)}</strong>
          <span className="catalog-bookmark">
            <Bookmark id={p.id} />
          </span>
        </div>
        <span className="secondary" aria-hidden="true">
          Подробнее <Icon name="arrow_forward" size={21} />
        </span>
      </div>
    </article>
  )
}

export function selectCatalog(
  { programs, regions: coverage }: CatalogState,
  query: URLSearchParams,
  saved: string[],
) {
  const regions = [
    'Все регионы',
    'Вся Россия',
    ...Array.from(new Set([...coverage.map((r) => r.name), ...programs.flatMap((p) => p.regions)]))
      .filter((x) => x !== 'Вся Россия')
      .sort((a, b) => a.localeCompare(b, 'ru')),
  ]
  const source = query.get('source') || ''
  const search = (query.get('q') ?? '').slice(0, 300)
  const onlySaved = query.get('saved') === '1'
  const region = Math.max(0, regions.indexOf(query.get('region') ?? ''))
  const sort = Math.max(
    0,
    sortOptions.findIndex((_, i) => String(i) === query.get('sort')),
  )
  const selectedKinds = query.getAll('kind')
  const selectedStates = query.getAll('state')
  const min = query.get('min') ?? ''
  const max = query.get('max') ?? ''
  const invalidRange = Boolean(max) && Number(min) > Number(max)

  const results = searchPrograms(
    search,
    programs.filter(
      (p) =>
        (!onlySaved || saved.includes(p.id)) &&
        (!source ||
          p.source === source ||
          p.details?.source === source ||
          p.official?.source === source) &&
        (!selectedKinds.length || selectedKinds.includes(String(typeNames.indexOf(p.type)))) &&
        (selectedStates.length
          ? selectedStates.includes(String(statuses.indexOf(p.status)))
          : onlySaved || !!source || listedStatuses.includes(p.status)) &&
        (!region || p.regions.includes(regions[region])) &&
        (!min || (p.max !== null && p.max >= Number(min))) &&
        (!max || (p.max !== null && p.max <= Number(max))),
    ),
  )
  if (sort === 1) results.sort((a, b) => (a.deadline || 'z').localeCompare(b.deadline || 'z'))
  if (sort === 2) results.sort((a, b) => (b.max ?? -1) - (a.max ?? -1))
  if (sort === 3) results.sort((a, b) => (a.max ?? Infinity) - (b.max ?? Infinity))
  const breakdown = listedStatuses.flatMap(status => {
    const count = results.filter(p => p.status === status).length
    return count ? [states[status] + ' — ' + count.toLocaleString('ru-RU')] : []
  })
  const emptySaved = onlySaved && saved.length === 0
  const requestedPage = Number(query.get('page') ?? 1)
  const pageCount = Math.ceil(results.length / pageSize) || 1
  const invalidPage = !Number.isSafeInteger(requestedPage) || requestedPage < 1 ||
    (query.has('page') && String(requestedPage) !== query.get('page')) ||
    (!onlySaved && requestedPage > pageCount)
  const invalid = invalidPage || Boolean(query.get('region') && !region)
  const page = invalid ? 1 : Math.min(requestedPage, pageCount)
  const offset = (page - 1) * pageSize
  return {
    heading: catalogHeading(query, region ? regions[region] : null),
    invalid, page, pageCount, offset, total: results.length,
    breakdown: !source && !onlySaved && !selectedStates.length ? breakdown.join(' · ') : '',
    current: results.slice(offset, offset + pageSize),
    regions, region, sort, selectedKinds, selectedStates, min, max, invalidRange,
    onlySaved, emptySaved, source, search,
  }
}

export function Catalog({ query, selection }: {
  query: URLSearchParams
  selection: ReturnType<typeof selectCatalog>
}) {
  const { programs, feeds } = useCatalog()
  const {
    heading, page, pageCount, total, current, regions, region, sort, selectedKinds, selectedStates,
    min, max, invalidRange, onlySaved, emptySaved, source, search,
  } = selection
  const listedRegions = new Set(programs.filter((p) => listedStatuses.includes(p.status)).flatMap((p) => p.regions))
  const [small, setSmall] = useState(() => !import.meta.env.SSR && window.matchMedia('(max-width:740px)').matches)
  useEffect(() => {
    const media = window.matchMedia('(max-width:740px)')
    const resize = () => setSmall(media.matches)
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  const [text, setText] = useState(search)
  const [open, setOpen] = useState(false)
  useEffect(() => setText(search), [search])

  function update(key: string, value: string | string[]) {
    const next = new URLSearchParams(query)
    next.delete(key)
    next.delete('page')
    for (const entry of Array.isArray(value) ? value : [value]) {
      if (entry) next.append(key, entry)
    }

    navigate(catalogHref(next), true)
  }

  function clear() {
    setText('')
    navigate('/catalog' + (onlySaved ? '?saved=1' : ''), true)
  }

  function pageHref(index: number) {
    const next = new URLSearchParams(query)
    if (index > 1) next.set('page', String(index))
    else next.delete('page')
    return catalogHref(next)
  }

  return (
    <main className="container catalog">
      <div className="catalog-top">
        <div className="catalog-heading">
          <h1>{heading}</h1>
          {onlySaved && (
            <a href="/catalog">
              Все программы <Icon name="arrow_forward" size={20} />
            </a>
          )}
        </div>
        <div className="catalog-info">
          <a className="catalog-inn" href="/podbor"><Icon name="auto_awesome" size={18} /> Подобрать по ИНН</a>
          {source ? (
            <button onClick={() => update('source', '')}>
              {feeds.find((f) => f.id === source)?.name} ×
            </button>
          ) : (
            <a href="/journal/kak-nayti-podderzhku">
              Как выбрать программу <Icon name="arrow_forward" size={17} />
            </a>
          )}
        </div>
        <form
          className="catalog-search"
          action="/catalog"
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            if (!offerInnSearch(text)) update('q', text.trim())
          }}
        >
          <label className="catalog-text">
            <Icon name="search" size={25} />
            <input
              aria-label="Поиск программ"
              type="search"
              name="q"
              maxLength={300}
              value={text}
              placeholder={small || import.meta.env.SSR ? 'Название или цель' : 'Название программы или цель финансирования'}
              onChange={(event) => {
                setText(event.target.value)
                if (!event.target.value && search) update('q', '')
              }}
            />
          </label>
          <div className="catalog-region">
            <Icon name="location_on" size={21} />
            <Select
              label="Регион"
              name="region"
              choices={regions}
              value={region}
              onChange={(i) => update('region', i ? regions[i] : '')}
            />
          </div>
          <button type="submit" className="primary">
            Найти
          </button>
        </form>
      </div>
      <div className="catalog-body">
        <aside className="catalog-filters">
          <strong className="filter-label">
            Фильтры <Icon name="tune" size={23} />
          </strong>
          <button
            type="button"
            className="catalog-toggle"
            aria-expanded={open}
            aria-controls="catalog-filters"
            onClick={() => setOpen(!open)}
          >
            <Icon name="tune" size={22} /> Фильтры
            <Icon name={open ? 'keyboard_arrow_up' : 'keyboard_arrow_down'} size={20} />
          </button>
          <div id="catalog-filters" className={open ? 'is-open' : ''}>
            <CheckGroup
              label="Вид поддержки"
              choices={types}
              selected={selectedKinds}
              onChange={(next) => update('kind', next)}
            />
            <CheckGroup
              label="Статус программы"
              choices={statuses.map((k) => states[k])}
              selected={selectedStates}
              onChange={(next) => update('state', next)}
            />
            <fieldset className="catalog-amount">
              <legend>Сумма поддержки</legend>
              <div>
                <input
                  aria-label="Сумма от, ₽"
                  placeholder="От, ₽"
                  value={min}
                  inputMode="numeric"
                  maxLength={12}
                  aria-invalid={invalidRange}
                  onChange={(e) => update('min', e.target.value.replace(/\D/g, ''))}
                />
                <input
                  aria-label="Сумма до, ₽"
                  placeholder="До, ₽"
                  value={max}
                  inputMode="numeric"
                  maxLength={12}
                  aria-invalid={invalidRange}
                  onChange={(e) => update('max', e.target.value.replace(/\D/g, ''))}
                />
              </div>
              {invalidRange && <p role="alert">Минимальная сумма больше максимальной</p>}
            </fieldset>
            <button className="secondary" onClick={clear}>
              Сбросить фильтры
            </button>
            <button className="primary" onClick={() => setOpen(false)}>
              Показать результаты ({total})
            </button>
          </div>
        </aside>
        <section className="catalog-results" aria-label="Результаты поиска">
          <div className="catalog-results-bar">
            <div className="catalog-toolbar">
              <h2 aria-live="polite">{countLabel(total)}</h2>
              <div>
                <Icon name="sort" size={22} />
                <Select
                  label="Сортировка"
                  choices={sortOptions}
                  value={sort}
                  onChange={(i) => update('sort', i ? String(i) : '')}
                />
              </div>
            </div>
          </div>
          <div className="catalog-scroll" tabIndex={0} aria-label="Список программ поддержки">
            {current.map((p, i) => (
              <CatalogRow program={p} key={p.id} lazy={i > 2} />
            ))}
            {pageCount > 1 && (
              <nav className="catalog-pagination" aria-label="Страницы каталога">
                {page > 1 && (
                  <a className="secondary" href={pageHref(page - 1)} rel="prev">
                    <Icon name="arrow_back" size={18} /> Назад
                  </a>
                )}
                <span aria-current="page">Страница {page} из {pageCount}</span>
                {page < pageCount && (
                  <a className="secondary" href={pageHref(page + 1)} rel="next">
                    Далее <Icon name="arrow_forward" size={18} />
                  </a>
                )}
              </nav>
            )}
            {!total && (
              <div className="catalog-empty">
                <Icon name={emptySaved ? 'bookmark_border' : 'search_off'} size={38} />
                <strong className="empty-title">{emptySaved ? 'Здесь пока нет программ' : 'Программы не найдены'}</strong>
                <p>
                  {emptySaved
                    ? 'Нажмите на закладку в карточке программы, чтобы сохранить её.'
                    : 'Измените запрос или сбросьте фильтры.'}
                </p>
                {emptySaved ? (
                  <a className="secondary" href="/catalog">
                    В каталог
                  </a>
                ) : (
                  <button className="secondary" onClick={clear}>
                    Сбросить фильтры
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
      <CatalogBrowse regions={regions.filter((name) => listedRegions.has(name))} />
    </main>
  )
}

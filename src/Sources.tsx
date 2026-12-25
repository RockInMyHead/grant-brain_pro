import { useState } from 'react'
import { formatTime, Icon, useCatalog } from './shared'
const labels: Record<string, string> = {
  ok: 'Получено',
  partial: 'Частично',
  error: 'Сбой',
  running: 'Сбор',
  interrupted: 'Прервано',
}
export function Sources() {
  const { feeds, regions, programs, runs } = useCatalog()
  const [search, setSearch] = useState('')
  const open = programs.filter((p) => p.status === 'open').length
  const count = regions.filter((r) => !r.error).length
  const rows = regions.filter((r) => r.name.toLowerCase().includes(search.trim().toLowerCase()))
  const current = programs.filter((p) => !['archived', 'stale', 'closed'].includes(p.status))
  const indexed = programs.filter((p) => p.secondary && p.status !== 'archived')
  const supplemented = indexed.filter((p) => p.details).length
  const officialDetails = programs.filter((p) => p.details && p.status !== 'archived').length
  const regionsWithOperators = regions.filter((r) => r.operators).length
  const regionsChecked = regions.filter((r) => r.operatorsChecked).length
  const regionsReachable = regions.filter((r) => r.operatorsReachable).length
  return (
    <main className="container sources-page">
      <a href="/catalog" className="program-back">
        <Icon name="arrow_back" size={20} />
        Каталог программ
      </a>
      <h1>Источники и обновления</h1>
      <div className="source-numbers">
        <a href="/catalog">
          <b>{current.length.toLocaleString('ru-RU')}</b>В каталоге
        </a>
        <a href="/catalog?state=0">
          <b>{open.toLocaleString('ru-RU')}</b>Подтверждён приём
        </a>
        <a href="/catalog?source=gisp-index">
          <b>{indexed.length.toLocaleString('ru-RU')}</b>Из индекса ГИСП
        </a>
        <div>
          <b>
            {count} <small>из {regions.length || '—'}</small>
          </b>
          Страниц регионов получено
        </div>
      </div>
      <section>
        <h2>Состояние источников</h2>
        <p>
          На {officialDetails.toLocaleString('ru-RU')} карточках есть расширенные сведения из
          официальных источников. Из них {supplemented.toLocaleString('ru-RU')} сверены со справочными
          записями регионального индекса.
        </p>
        <p>
          Страницы организаторов проверяются раз в 6 часов, региональный индекс — раз в сутки.
          Официальные карточки ГИСП обрабатываются пакетами. Если сайт не ответил, в журнале будет
          показана причина.
        </p>
        <div className="source-list">
          {feeds.map((f) => (
            <article key={f.id}>
              <div>
                <a href={f.url} target="_blank" rel="noreferrer">
                  {f.name} ↗
                </a>
                <small>
                  {f.secondary ? 'Вторичный источник' : 'Сайт организации'}
                  {f.asOf ? ' · данные от ' + formatTime(f.asOf) : ''}
                </small>
              </div>
              <div>
                <small>Последний сбор</small>
                {formatTime(f.successful)}
              </div>
              <div>
                <small>Следующая проверка с</small>
                {formatTime(f.nextDue)}
              </div>
              <span data-result={f.result}>{labels[f.result] || 'В очереди'}</span>
              <a className="feed-count" href={'/catalog?source=' + f.id}>
                {f.total}
                <Icon name="arrow_forward" size={18} />
              </a>
              {f.message && <small className="feed-error">{f.message}</small>}
            </article>
          ))}
          {!feeds.length && <p>Первая загрузка ещё не завершена.</p>}
        </div>
      </section>
      <section aria-labelledby="source-regions-heading">
        <h3 id="source-regions-heading">Регионы России</h3>
        <p>
          Адреса региональных операторов найдены для {regionsWithOperators} из {regions.length || '—'}{' '}
          регионов. Сайты проверены в {regionsChecked}, хотя бы один сайт ответил в {regionsReachable}.
          Счётчик рядом с регионом показывает местные меры из индекса.
        </p>
        <label className="coverage-search">
          <Icon name="search" />
          <input
            type="search"
            placeholder="Найти регион"
            aria-label="Найти регион"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <div className="coverage-grid">
          {rows.map((r) => (
            <a
              key={r.name}
              href={'/catalog?region=' + encodeURIComponent(r.name)}
              title={r.error || 'Проверено ' + formatTime(r.checked)}
            >
              <span>
                {r.name}
                <small>
                  {r.operators
                    ? 'Сайты: ' + r.operatorsChecked + ' из ' + r.operators + ' проверено'
                    : 'Адреса операторов пока уточняются'}
                </small>
              </span>
              <b>{r.error ? 'Сбой' : r.count}</b>
            </a>
          ))}
        </div>
        {!rows.length && (
          <p>{regions.length ? 'Регион не найден' : 'Обход регионов ещё не завершён.'}</p>
        )}
      </section>
      <section aria-labelledby="source-runs-heading">
        <strong className="source-runs-title" id="source-runs-heading">Журнал проверок</strong>
        <p>
          Изменения включают уточнения при разборе данных. Переход срока подачи отслеживается отдельно.
        </p>
        {runs.map((r) => (
          <div className="run-row" key={r.id}>
            <time>{formatTime(r.started)}</time>
            <strong>{feeds.find((f) => f.id === r.source)?.name}</strong>
            <span>{labels[r.result]}</span>
            <span>
              {r.message ||
                'Получено ' +
                  r.seen +
                  ' · новых ' +
                  r.added +
                  ' · изменено ' +
                  r.changed +
                  ' · в архив ' +
                  r.removed}
            </span>
          </div>
        ))}
      </section>
    </main>
  )
}

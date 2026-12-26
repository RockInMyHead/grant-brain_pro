import { Artwork, Icon, sky, useCatalog } from './shared'
import { offerInnSearch } from './inn-intent'
import logo from './assets/mark.svg'
import grants from './assets/support/business-grants.webp'
import subsidies from './assets/support/industrial-modernization.webp'
import loans from './assets/support/microfinance.webp'
import accelerators from './assets/support/startup-accelerators.webp'
import content from './home-content.json'
import './home.css'

const kindArt = [grants, subsidies, loans, accelerators]
const checkIcons = ['verified', 'assignment', 'calendar_month'] as const
const catalog = (key: string, value: string) => '/catalog?' + new URLSearchParams({ [key]: value })

function Action({ href = '/catalog', children }: { href?: string; children: string }) {
  return <a className="welcome-action" href={href}>{children}<Icon name="arrow_forward" size={17} /></a>
}

export function Home() {
  const { regions, programs } = useCatalog()
  const regionNames = [...new Set(['Вся Россия', ...regions.map(r => r.name), ...programs.flatMap(p => p.regions)])]
  const shortcuts = content.regions.filter(region => regionNames.includes(region))
  const examples = content.exampleUrls.map(url =>
    programs.find(p => [p.url, p.details?.url, p.official?.url].includes(url)),
  ).filter(program => program !== undefined)

  const cabinetExample = examples.find(p => p.url === content.exampleUrls[2])

  return (
    <main className="home welcome">
      <section className="welcome-hero">
        <div className="welcome-sky"><img src={sky} alt="" fetchPriority="high" /></div>
        <div className="welcome-lead">
          <h1>Поддержка <em>для бизнеса</em></h1>
          <p>{content.intro}</p>
          <form className="hero-search" role="search" action="/catalog" onSubmit={event => {
            event.preventDefault()
            const query = new URLSearchParams()
            for (const [key, value] of new FormData(event.currentTarget)) {
              if (typeof value === 'string' && value.trim()) query.set(key, value.trim())
            }
            if (offerInnSearch(query.get('q') ?? '')) return
            location.assign(query.size ? '/catalog?' + query : '/catalog')
          }}>
            <label className="welcome-query"><Icon name="auto_awesome" size={21} />
              <input type="search" name="q" aria-label="На что нужна поддержка?" placeholder="На что нужна поддержка?" />
            </label>
            <div className="welcome-search-controls">
              <label className="welcome-select"><Icon name="location_on" size={17} />
                <select name="region" aria-label="Регион">
                  <option value="">Все регионы</option>
                  {regionNames.map(region => <option key={region}>{region}</option>)}
                </select>
              </label>
              <button className="primary">Найти программы <Icon name="arrow_forward" size={17} /></button>
            </div>
          </form>
          <div className="welcome-suggestions">
            <a className="welcome-inn" href="/podbor"><Icon name="auto_awesome" size={16} /> Подобрать по ИНН</a>
            <span>Например</span>
            {content.suggestions.map(([label, query]) => <a key={query} href={catalog('q', query)}>{label}</a>)}
          </div>
        </div>
      </section>

      {regions.length > 0 && <aside className="welcome-mobile welcome-trust">
        <strong><Icon name="location_on" size={17} />{regions.length} регионов в каталоге</strong>
        <a href="/journal/pravila-otbora"><Icon name="calendar_month" size={17} />Как проверить условия и сроки</a>
      </aside>}

      <section className="welcome-section">
        <header><h2 className="welcome-title">Поддержка по задачам</h2><Action>Весь каталог</Action></header>
        <div className="welcome-topics">
          {content.topics.map(([title, description, tag, query, art]) => (
            <article key={title} className="welcome-topic">
              <div className="welcome-topic-art"><Artwork index={Number(art)} /><span>{tag}</span></div>
              <div className="welcome-card-copy">
                <strong className="welcome-subtitle">{title}</strong><p>{description}</p>
                <a href={catalog('q', String(query))}>Смотреть подборку <Icon name="arrow_forward" size={17} /></a>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="welcome-section">
        <header><h3 className="welcome-title">Виды поддержки</h3><Action>Весь каталог</Action></header>
        <div className="welcome-kinds">
          {content.kinds.map(([title, description, label], i) => (
            <article key={title} className="welcome-kind">
              <img src={kindArt[i]} alt="" loading="lazy" />
              <div className="welcome-card-copy">
                <strong className="welcome-subtitle">{title}</strong><p>{description}</p>
                <a aria-label={label} href={catalog('kind', String(i))}>{label}<Icon name="arrow_forward" size={17} /></a>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="welcome-regions" aria-labelledby="welcome-regions-title">
        <header><div><strong className="welcome-title" id="welcome-regions-title">Поддержка в вашем регионе</strong><p>Найдите местные и федеральные программы для своего бизнеса.</p></div>
          {regions.length > 0 && <p className="welcome-count"><strong>{regions.length} регионов</strong>в каталоге Grantbrain</p>}
        </header>
        <div className="welcome-chips">
          {shortcuts.map(region => <Action key={region} href={catalog('region', region)}>{region}</Action>)}
        </div>
        <Action>Посмотреть все регионы</Action>
      </section>

      {!!examples.length && <section className="welcome-mobile welcome-examples">
        <strong className="welcome-title">Примеры программ</strong><p>Условия и сроки приёма уточняйте на сайте организатора.</p>
        {examples.map(p => <article key={p.id} className="welcome-card-copy">
          <span>{p.type}</span><strong className="welcome-subtitle"><a href={'/program/' + p.id}>{p.title}</a></strong><p>{p.region}</p>
          <p>{p.details?.operator || p.sourceName}</p>
          <a href={p.details?.url || p.official?.url || p.url}>Сайт организатора <Icon name="arrow_forward" size={17} /></a>
        </article>)}
      </section>}

      <section className="welcome-flow" aria-labelledby="welcome-steps-title">
        <div>
          <strong className="welcome-title" id="welcome-steps-title">Как выбрать <em>программу</em></strong>
          <ol>{content.steps.map(([title, description], index) =>
            <li key={title}><span aria-hidden="true">{index + 1}</span><div><strong className="welcome-subtitle">{title}</strong><p>{description}</p></div></li>,
          )}</ol>
          <Action>Перейти в каталог</Action>
        </div>
        <div className="welcome-checks"><div>
          <strong className="welcome-subtitle">Перед подачей</strong><p>Сверьте пункты в положении об отборе.</p>
          <ul>{content.checks.map(([title, description], index) =>
            <li key={title}><Icon name={checkIcons[index]} size={18} /><div><strong>{title}</strong><p>{description}</p></div></li>,
          )}</ul>
        </div></div>
      </section>

      <section className="welcome-mobile welcome-sources">
        <strong className="welcome-title">В журнале Grantbrain</strong>
        <div>
          <article><Icon name="search" size={20} /><a href="/journal/kak-nayti-podderzhku">Где искать поддержку для бизнеса</a></article>
          <article><Icon name="description" size={20} /><a href="/journal/dokumenty-na-subsidiyu">Как собрать документы на субсидию</a></article>
        </div>
      </section>

      <section className="welcome-mobile welcome-account">
        <strong>Личный кабинет</strong><strong className="welcome-title">Программы под рукой</strong>
        <p>Добавляйте программы в избранное, чтобы вернуться к условиям и срокам в любой момент.</p>
        <Action href="#/account">Войти в кабинет</Action>
        <div>
          <a href="#/catalog?saved=1"><Icon name="bookmark" size={17} /> Избранное</a>
          {cabinetExample && <article><strong className="welcome-subtitle"><a href={'/program/' + cabinetExample.id}>{cabinetExample.title}</a></strong><p>{cabinetExample.type} · {cabinetExample.region}</p></article>}
          <a href="/catalog"><Icon name="search" size={17} /> Найти программу</a>
        </div>
      </section>

      <section className="welcome-end">
        <section className="welcome-faq" aria-labelledby="welcome-faq-title"><strong className="welcome-title" id="welcome-faq-title">Частые вопросы</strong>
          <dl>{content.questions.map(([question, answer]) => <div key={question}><dt>{question}</dt><dd>{answer}</dd></div>)}</dl>
        </section>
        <aside className="welcome-next">
          <div><img src={sky} alt="" loading="lazy" /></div>
          <strong className="welcome-title">Найдите поддержку<br />для своего бизнеса</strong>
          <p>Начните с региона или задачи.</p><Action>Открыть каталог</Action>
        </aside>
      </section>

      <footer className="welcome-footer">
        <a className="brand" href="/"><img src={logo} alt="" />Grantbrain</a>
        <a href="/journal">Журнал для бизнеса</a>
        <a href="/catalog">Каталог мер поддержки</a>
      </footer>
    </main>
  )
}

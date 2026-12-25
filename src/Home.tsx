import { Artwork, Icon, sky, useCatalog } from './shared'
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
            <span>Например</span>
            {content.suggestions.map(([label, query]) => <a key={query} href={catalog('q', query)}>{label}</a>)}
          </div>
        </div>
      </section>

      {regions.length > 0 && <aside className="welcome-mobile welcome-trust">
        <strong><Icon name="location_on" size={17} />{regions.length} регионов в каталоге</strong>
        <a href="/about"><Icon name="calendar_month" size={17} />Сроки и условия у организаторов</a>
      </aside>}

      <section className="welcome-section">
        <header><h2>Поддержка по задачам</h2><Action>Весь каталог</Action></header>
        <div className="welcome-topics">
          {content.topics.map(([title, description, tag, query, art]) => (
            <article key={title} className="welcome-topic">
              <div className="welcome-topic-art"><Artwork index={Number(art)} /><span>{tag}</span></div>
              <div className="welcome-card-copy">
                <h3>{title}</h3><p>{description}</p>
                <a href={catalog('q', String(query))}>Смотреть подборку <Icon name="arrow_forward" size={17} /></a>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="welcome-section">
        <header><h2>Виды поддержки</h2><Action>Весь каталог</Action></header>
        <div className="welcome-kinds">
          {content.kinds.map(([title, description, label], i) => (
            <article key={title} className="welcome-kind">
              <img src={kindArt[i]} alt="" loading="lazy" />
              <div className="welcome-card-copy">
                <h3>{title}</h3><p>{description}</p>
                <a aria-label={label} href={catalog('kind', String(i))}>{label}<Icon name="arrow_forward" size={17} /></a>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="welcome-regions">
        <header><div><h2>Поддержка в вашем регионе</h2><p>Найдите местные и федеральные программы для своего бизнеса.</p></div>
          {regions.length > 0 && <p className="welcome-count"><strong>{regions.length} регионов</strong>в каталоге Grantbrain</p>}
        </header>
        <div className="welcome-chips">
          {shortcuts.map(region => <Action key={region} href={catalog('region', region)}>{region}</Action>)}
        </div>
        <Action>Посмотреть все регионы</Action>
      </section>

      {!!examples.length && <section className="welcome-mobile welcome-examples">
        <h2>Примеры программ</h2><p>Условия и сроки приёма уточняйте на сайте организатора.</p>
        {examples.map(p => <article key={p.id} className="welcome-card-copy">
          <span>{p.type}</span><h3><a href={'/program/' + p.id}>{p.title}</a></h3><p>{p.region}</p>
          <p>{p.details?.operator || p.sourceName}</p>
          <a href={p.details?.url || p.official?.url || p.url}>Сайт организатора <Icon name="arrow_forward" size={17} /></a>
        </article>)}
      </section>}

      <section className="welcome-flow">
        <div>
          <h2>От поиска <em>до заявки</em></h2>
          <ol>{content.steps.map(([title, description], index) =>
            <li key={title}><span aria-hidden="true">{index + 1}</span><div><h3>{title}</h3><p>{description}</p></div></li>,
          )}</ol>
          <Action>Перейти в каталог</Action>
        </div>
        <div className="welcome-checks"><div>
          <h3>Перед подачей</h3><p>Сверьте пункты в положении об отборе.</p>
          <ul>{content.checks.map(([title, description], index) =>
            <li key={title}><Icon name={checkIcons[index]} size={18} /><div><strong>{title}</strong><p>{description}</p></div></li>,
          )}</ul>
        </div></div>
      </section>

      <section className="welcome-mobile welcome-sources">
        <h2>Откуда сведения</h2><p>В карточке видны источник и дата проверки, а срок подачи указан отдельно.</p>
        <div>{content.sources.map(([name, description, label, url], index) =>
          <article key={name}><Icon name={index === 0 ? 'verified' : 'info'} size={20} />
            <div><h3>{name}</h3><p>{description}</p><a href={url}>{label}</a></div>
          </article>,
        )}</div>
      </section>

      <section className="welcome-mobile welcome-account">
        <strong>Личный кабинет</strong><h2>От избранного к черновику</h2>
        <p>Сохраняйте подходящие программы и возвращайтесь к черновикам в удобное время.</p>
        <Action href="#/account">Войти в кабинет</Action>
        <div>
          <nav aria-label="Разделы кабинета"><a href="#/catalog?saved=1">Избранное</a><a href="#/applications">Черновики</a></nav>
          {cabinetExample && <article><h3><a href={'/program/' + cabinetExample.id}>{cabinetExample.title}</a></h3><p>{cabinetExample.type} · {cabinetExample.region}</p></article>}
          <a href="/catalog"><Icon name="assignment" size={17} /> Подобрать программу для черновика</a>
        </div>
      </section>

      <section className="welcome-end">
        <div className="welcome-faq"><h2>Частые вопросы</h2>
          <dl>{content.questions.map(([question, answer]) => <div key={question}><dt>{question}</dt><dd>{answer}</dd></div>)}</dl>
        </div>
        <aside className="welcome-next">
          <div><img src={sky} alt="" loading="lazy" /></div>
          <h2>Найдите поддержку<br />для своего бизнеса</h2>
          <p>Начните с региона или задачи.</p><Action>Открыть каталог</Action>
        </aside>
      </section>

      <footer className="welcome-footer">
        <a className="brand" href="/"><img src={logo} alt="" />Grantbrain</a>
        <a href="/catalog">Каталог мер поддержки</a>
      </footer>
    </main>
  )
}

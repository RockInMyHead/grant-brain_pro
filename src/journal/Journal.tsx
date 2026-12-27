import { useEffect, useState, type CSSProperties } from 'react'
import { Insert } from './Inserts'
import { Header, mark } from '../Header'
import { Icon } from '../shared'
import { SeoLinks } from '../SeoLinks'
import { PageMetadata, missingPage, type Page } from '../PublicPage'
import { stories, topics, type Story } from './content'

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow' })

function Footer() {
  return <footer className="journal-footer">
    <a className="brand" href="/"><img src={mark} alt="" />Grantbrain</a>
    <a href="/journal">Журнал</a>
    <a href="/catalog">Каталог программ <Icon name="arrow_forward" size={17} /></a>
  </footer>
}

function Cover({ story, eager = false }: { story: Story; eager?: boolean }) {
  return <div className="journal-art" style={{ background: story.tint }}>
    <img className="journal-cover" width={1440} height={810} src={story.cover} alt={story.alt}
      loading={eager ? 'eager' : 'lazy'} decoding="async" />
  </div>
}

function Byline({ story, dated }: { story: Story; dated?: boolean }) {
  return <div className="journal-byline">
    <span>{story.topic}</span>
    {dated && <time dateTime={story.published}>{dateFormat.format(new Date(story.published))}</time>}
    <span><Icon name="schedule" size={16} />{Math.ceil(story.words / 180)} мин</span>
  </div>
}

function StoryLink({ story, feature = false }: { story: Story; feature?: boolean }) {
  return <article className="journal-item">
    <a href={story.path} data-story={story.slug}>
      <Cover story={story} eager={feature} />
      <div>
        <Byline story={story} />
        {feature ? <h2>{story.title}</h2> : <strong className="journal-title">{story.title}</strong>}
        {feature && <p>{story.description}</p>}
      </div>
    </a>
  </article>
}

function JournalIndex() {
  const [topic, setTopic] = useState('')
  const filtered = topic ? stories.filter(s => s.topic === topic) : stories.slice(3)
  return <main className="journal container">
    <header className="journal-heading">
      <h1>Журнал <em>Grantbrain</em></h1>
      <p>Как найти поддержку для бизнеса, разобраться в условиях и подготовить заявку</p>
    </header>
    <section className="journal-front" aria-label="С чего начать">
      <StoryLink story={stories[0]} feature />
      <div>{stories.slice(1, 3).map(story => <StoryLink story={story} key={story.slug} />)}</div>
    </section>
    <section className="journal-library">
      <header>
        <h3>{topic || 'Другие статьи'}</h3>
        <div role="group" aria-label="Темы статей" className="journal-filters">
          {['', ...topics].map(key => <button type="button" key={key} aria-pressed={key === topic}
            onClick={() => setTopic(key)}>{key || 'Все темы'}</button>)}
        </div>
      </header>
      <div className="journal-grid" aria-live="polite">
        {filtered.map(story => <StoryLink key={story.slug} story={story} />)}
      </div>
    </section>
    <SeoLinks title="Подборки программ по виду поддержки" links={[
      { href: '/catalog?kind=0', label: 'Гранты для бизнеса' },
      { href: '/catalog?kind=1', label: 'Субсидии для бизнеса' },
      { href: '/catalog?kind=2', label: 'Льготные займы и кредиты' },
      { href: '/catalog?kind=3', label: 'Акселераторы' },
      { href: '/podbor', label: 'Подбор мер поддержки по ИНН' },
    ]} />
    <Footer />
  </main>
}

function Checklist({ story }: { story: Story }) {
  const key = 'journal:' + story.slug + ':' + story.published
  const [done, setDone] = useState<number[]>([])
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '[]')
      if (Array.isArray(saved)) setDone(story.checklist.map((_, i) => i).filter(i => saved.includes(i)))
    } catch { /* Checkboxes also work without persistent storage. */ }
  }, [key, story])
  function toggle(index: number) {
    const next = done.includes(index) ? done.filter(i => i !== index) : [...done, index]
    setDone(next)
    try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* Private browsing */ }
  }
  return <section id="checklist" className="story-checks" aria-labelledby="checklist-title">
    <header><h3 id="checklist-title">Что проверить</h3>
      <span aria-live="polite">{done.length} из {story.checklist.length}</span>
    </header>
    {story.checklist.map((item, i) => <label key={item}>
      <input type="checkbox" checked={done.includes(i)} onChange={() => toggle(i)} />
      {item}
    </label>)}
  </section>
}

function Contents({ story }: { story: Story }) {
  const [active, setActive] = useState('')
  const items = [
    ...story.sections.map((s, i) => ({ id: 'part-' + (i + 1), title: s.title })),
    { id: 'checklist', title: 'Что проверить' }, { id: 'references', title: 'Официальные материалы' },
  ]
  useEffect(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('.story-copy > [id]'))
    const update = () => {
      const passed = nodes.filter(n => n.getBoundingClientRect().top < window.innerHeight * .3)
      setActive(passed.at(-1)?.id || '')
    }
    if (location.hash) nodes.find(n => '#' + n.id === location.hash)?.scrollIntoView()
    update()
    window.addEventListener('scroll', update, { passive: true })
    return () => window.removeEventListener('scroll', update)
  }, [story])
  return <nav className="story-toc" aria-label="Содержание статьи">
    <strong>В этой статье</strong>
    {items.map(item => <a key={item.id} aria-current={active === item.id ? 'location' : undefined}
      href={'#' + item.id}>{item.title}</a>)}
  </nav>
}

function Article({ story }: { story: Story }) {
  const related = stories.filter(item => item !== story && item.topic === story.topic)
  return <main className="journal container" style={{ '--paper': story.tint } as CSSProperties}>
    <nav className="story-back" aria-label="Путь к статье">
      <a href="/">Главная</a><span>/</span><a href="/journal">Журнал</a><span>/</span>{story.topic}
    </nav>
    <article className="story">
      <header className="story-hero">
        <div>
          <Byline story={story} dated />
          <h1>{story.title}</h1>
          <p>{story.lead}</p>
          <span className="story-author"><img src={mark} alt="" width={22} height={22} />Grantbrain</span>
        </div>
        <Cover story={story} eager />
      </header>
      <div className="story-body">
        <Contents story={story} />
        <div className="story-copy">
          {story.sections.map(({ title, paragraphs }, i) =>
            <section id={'part-' + (i + 1)} key={title} aria-label={title}>
              {i === 0 ? <h2>{title}</h2> : <strong className="story-subtitle" role="heading" aria-level={2}>{title}</strong>}
              {paragraphs.map(p => <p key={p}>{p}</p>)}
              {i === 1 && <Insert slug={story.slug} />}
            </section>)}
          <aside className="story-note">{story.takeaway}</aside>
          <Checklist story={story} />
          <section id="references" className="story-links" aria-label="Официальные материалы">
            <strong className="story-subtitle">Официальные материалы</strong>
            {story.links.map(link => <a href={link.url} key={link.url} target="_blank" rel="noopener noreferrer">
              {link.title}<Icon name="arrow_forward" size={20} />
            </a>)}
          </section>
          <a className="primary story-action" href={story.catalog}>Программы в каталоге <Icon name="arrow_forward" size={19} /></a>
        </div>
      </div>
    </article>
    <section className="journal-library" aria-label="По этой теме">
      <header><strong>Читайте также</strong><a href="/journal">Все статьи <Icon name="arrow_forward" size={18} /></a></header>
      <div className="journal-grid">
        {related.map(item => <StoryLink story={item} key={item.slug} />)}
      </div>
    </section>
    <SeoLinks title="Подборки программ по виду поддержки" links={[
      { href: '/catalog?kind=0', label: 'Гранты для бизнеса' },
      { href: '/catalog?kind=1', label: 'Субсидии для бизнеса' },
      { href: '/catalog?kind=2', label: 'Льготные займы и кредиты' },
      { href: '/catalog?kind=3', label: 'Акселераторы' },
      { href: '/podbor', label: 'Подбор мер поддержки по ИНН' },
    ]} />
    <Footer />
  </main>
}

export function journalPage(path: string): Page {
  if (path === '/journal') return {
    title: 'Журнал о грантах, субсидиях и займах для бизнеса | Grantbrain',
    description: 'Практические статьи о поддержке бизнеса в России. Как выбрать программу, проверить требования фонда, составить смету и подготовить документы.',
    canonical: path, schema: 'CollectionPage', breadcrumbs: ['Журнал'],
    stories, content: <JournalIndex />,
  }
  const story = stories.find(item => item.path === path)
  if (!story) return missingPage
  return {
    title: story.title + ' | Grantbrain', description: story.description,
    canonical: path, schema: 'BlogPosting', breadcrumbs: ['Журнал', story.title],
    story, content: <Article story={story} />,
  }
}

export default function Journal({ path, origin }: { path: string; origin: string }) {
  const page = journalPage(path)
  return <div className="site journal-site">
    <PageMetadata page={page} origin={origin} />
    <Header path={path} savedOnly={false} />
    {page.content}
  </div>
}

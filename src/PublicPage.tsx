import { useLayoutEffect, type ReactElement } from 'react'
import type { Story } from './journal/content'
import { AdminLogin } from './Admin'
import { Catalog, countLabel, listedStatuses, selectCatalog, types } from './Catalog'
import { InnSearch } from './InnSearch'
import { ProgramDetail } from './Programs'
import { SeoLinks, browseCollections, relatedCatalogLinks } from './SeoLinks'
import { sky, type CatalogState, type Program } from './shared'
import welcome from './home-content.json'

type Metadata = {
  title: string
  description?: string
  canonical?: string
  indexable?: boolean
  schema?: 'WebSite' | 'CollectionPage' | 'WebPage' | 'BlogPosting'
  story?: Story
  stories?: Story[]
  breadcrumbs?: string[]
  selection?: ReturnType<typeof selectCatalog>
  program?: Program
}
export type Page = Metadata & { content: ReactElement; status?: number }
type MetaProps = { page: Metadata; origin: string }

export const missingPage: Page = {
  status: 404,
  title: 'Страница не найдена | Grantbrain',
  content: (
    <main className="container not-found">
      <h1>Страница не найдена</h1>
      <h2>Как найти программу?</h2>
      <p>Проверьте адрес или найдите программу по названию в каталоге.</p>
      <h3>Разделы Grantbrain</h3>
      <nav><a href="/catalog">Каталог мер поддержки</a> · <a href="/">Главная</a></nav>
    </main>
  ),
}

const tracking = /^(utm_[a-z_]+|yclid|gclid|gbraid|wbraid|fbclid|ysclid)$/
const plain = (value: string) => value.replace(/\s+/g, ' ').trim()
function shorten(value: string, size = 160) {
  const text = plain(value)
  return text.length > size ? text.slice(0, size - 1).replace(/\s+\S*$/, '') + '…' : text
}
export function indexableProgram(p: Program) {
  if (!listedStatuses.includes(p.status)) return false
  const d = p.details
  if (d && (d.overview || d.eligibility || d.terms || d.uses || d.documents ||
    d.stages.length || d.links.some(link => link.url !== d.url))) return true
  return !p.secondary && (Boolean(p.max || p.start || p.deadline) || plain(p.description).length >= 90)
}

function catalogPage(query: URLSearchParams, data: CatalogState, saved: string[]): Page {
  if (import.meta.env.SSR && query.get('saved') === '1') return {
    title: 'Избранное | Grantbrain',
    content: (
      <main className="container not-found">
        <h1>Избранное</h1>
        <h2>Сохранённые программы</h2>
        <p><a href="/#/login?next=%2Fcatalog%3Fsaved%3D1">Войти в личный кабинет</a></p>
        <h3>Как добавить программу?</h3>
        <p>Откройте <a href="/catalog">каталог</a> и нажмите на закладку рядом с названием программы.</p>
      </main>
    ),
  }
  const selection = selectCatalog(data, query, saved)
  if (selection.invalid) return missingPage
  const { heading, region, regions, selectedKinds, page, total, breakdown } = selection
  const params = new URLSearchParams()
  if (region) params.set('region', regions[region])
  const kind = selectedKinds[0]
  if (types.some((_, i) => String(i) === kind)) params.set('kind', kind)
  if (page > 1) params.set('page', String(page))
  const landing = [...query.keys()].every(key => ['region', 'kind', 'page'].includes(key) || tracking.test(key)) &&
    ['page', 'region', 'kind'].every(key => query.getAll(key).length <= 1) &&
    (!query.has('kind') || params.has('kind')) && (!query.has('region') || params.has('region')) &&
    !(region && kind)
  const suffix = page > 1 ? ' · страница ' + page : ''
  const pageTitle = region
    ? heading + suffix + ' | Grantbrain'
    : (page > 1
      ? heading + ' · страница ' + page
      : (kind ? types[Number(kind)] + ' для бизнеса' : 'Гранты, субсидии, займы и акселераторы для бизнеса')) + ' | Grantbrain'
  return {
    title: pageTitle,
    description: shorten(heading + suffix + '. В подборке ' + countLabel(total) + '. ' +
      (breakdown ? breakdown + '. ' : '') + 'Суммы, сроки, условия и документы организаторов.'),
    canonical: landing ? '/catalog' + (params.size ? '?' + params : '') : undefined,
    indexable: landing && (region || kind ? total >= 3 : total > 0),
    schema: 'CollectionPage',
    breadcrumbs: [heading],
    selection,
    content: (
      <>
        <Catalog query={query} selection={selection} />
        <div className="container catalog-related">
          <SeoLinks title="Подборки мер поддержки" links={browseCollections(data.programs)} />
          <nav className="seo-popular" aria-label="Популярные статьи">
            <a href="/journal/kak-nayti-podderzhku">Где искать господдержку для бизнеса</a>
            <a href="/journal/podbor-po-inn">Как подобрать меры поддержки по ИНН</a>
            <a href="/journal/pravila-otbora">Как читать положение о конкурсе</a>
          </nav>
        </div>
      </>
    ),
  }
}

function programPage(p: Program): Page {
  const deadline = p.deadline && new Date(p.deadline).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' })
  // Keep the distinctive quoted name when a long operator prefix would push it out of the title.
  const title = plain(p.title)
  const quoted = title.match(/«[^»]+»/)?.[0]
  const name = quoted && !shorten(title, 85).includes(quoted)
    ? shorten(quoted, 85) + ' · ' + p.type
    : shorten(title, 85)
  const region = p.region !== 'Регион не указан' && !name.includes(p.region) ? shorten(p.region, 42) : ''
  const facts = [name, region, p.statusText, deadline && 'до ' + deadline, p.amount].filter(Boolean)
  const detail = p.details?.overview || p.details?.eligibility || p.description || p.indexSummary
  if (detail && plain(detail) !== title && !detail.startsWith('Оператор —')) facts.push(detail)
  return {
    title: [name, region].filter(Boolean).join(' · ') + ' | Grantbrain',
    description: shorten(facts.join(' · ')),
    canonical: '/program/' + p.id,
    schema: 'WebPage',
    indexable: indexableProgram(p),
    breadcrumbs: ['Каталог программ', p.title],
    program: p,
    content: (
      <>
        <ProgramDetail program={p} />
        <div className="container program-related">
          <SeoLinks title="Другие подборки" links={[
            ...relatedCatalogLinks([p]),
            { href: '/podbor', label: 'Подобрать по ИНН' },
            { href: '/catalog', label: 'Весь каталог программ' },
          ]} />
        </div>
      </>
    ),
  }
}

// Only public paths are resolved here. User profiles and admin data stay client-side.
export function resolvePage(path: string, query: URLSearchParams, data: CatalogState, saved: string[]): Page {
  if (path === '/') return {
    title: 'Гранты, субсидии и займы для бизнеса в России | Grantbrain',
    description: 'Найдите гранты, субсидии, льготные займы и акселераторы для бизнеса в России. Фильтры по регионам и ссылки на условия и документы организаторов.',
    canonical: '/',
    schema: 'WebSite',
    content: <InnSearch home />,
  }
  if (path === '/podbor') return {
    title: 'Подбор мер поддержки бизнеса по ИНН для ИП и компаний | Grantbrain',
    description: 'Введите ИНН организации или ИП. Grantbrain проверит данные ФНС и подберёт программы поддержки с учётом региона, основного ОКВЭД и категории МСП.',
    canonical: '/podbor', schema: 'WebPage', breadcrumbs: ['Подбор по ИНН'],
    content: (
      <>
        <InnSearch />
        <div className="container inn-related">
          <SeoLinks title="Если нужен каталог" links={browseCollections(data.programs)} />
        </div>
      </>
    ),
  }
  if (path === '/admin') return {
    title: 'Вход в админку — Grantbrain',
    description: 'Вход в панель администратора Grantbrain по логину и паролю.',
    indexable: false,
    content: <AdminLogin />,
  }
  if (path === '/catalog') return catalogPage(query, data, saved)
  if (/^\/program\/[a-z0-9-]+$/.test(path)) {
    const p = data.programs.find(item => item.id === path.slice('/program/'.length))
    if (p) return programPage(p)
  }
  return missingPage
}

export function robotsFor(page: Metadata, origin: string) {
  return origin && page.canonical && page.indexable !== false ? 'index,follow' : 'noindex,follow'
}

export function PageHead({ page, origin }: MetaProps) {
  const { title, description, canonical, story, stories } = page
  const cover = story || stories?.[0]
  const url = origin && canonical ? origin + canonical : ''
  const initial = import.meta.env.SSR ? { 'data-initial-head': '' } : {}
  return <>
    <title {...initial}>{title}</title>
    <meta {...initial} name="robots" content={robotsFor(page, origin)} />
    {url && <link {...initial} rel="alternate" type="application/rss+xml" title="Grantbrain" href={origin + '/feed.xml'} />}
    {description && <>
      <meta {...initial} name="description" content={description} />
      <meta {...initial} property="og:title" content={title} />
      <meta {...initial} property="og:description" content={description} />
      <meta {...initial} property="og:type" content={story ? 'article' : 'website'} />
      {story && <>
        <meta {...initial} property="article:published_time" content={story.published} />
        <meta {...initial} property="article:section" content={story.topic} />
        <meta {...initial} name="author" content="Grantbrain" />
      </>}
      <meta {...initial} property="og:site_name" content="Grantbrain" />
      <meta {...initial} property="og:locale" content="ru_RU" />
    </>}
    {url && <>
      <link {...initial} rel="canonical" href={url} />
      <meta {...initial} property="og:url" content={url} />
      <meta {...initial} property="og:image" content={origin + (cover?.cover || sky)} />
      {cover && <>
        <meta {...initial} property="og:image:alt" content={cover.alt} />
        <meta {...initial} name="twitter:card" content="summary_large_image" />
      </>}
    </>}
  </>
}

export function PageSchema({ page, origin }: MetaProps) {
  if (robotsFor(page, origin) !== 'index,follow' || !page.schema) return null
  const { schema, title, description, breadcrumbs, selection, program } = page
  const url = origin + page.canonical
  const site = { '@type': 'WebSite', name: 'Grantbrain', url: origin + '/' }
  const entity: Record<string, unknown> = {
    '@type': schema, url, name: schema === 'WebSite' ? 'Grantbrain' : title, description, inLanguage: 'ru',
  }
  if (schema !== 'WebSite') entity.isPartOf = site
  if (schema === 'WebSite') {
    entity.hasPart = welcome.questions.map(([question, answer]) => ({
      '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer },
    }))
  }
  if (selection) {
    entity.mainEntity = {
      '@type': 'ItemList', name: selection.heading, numberOfItems: selection.total,
      itemListElement: selection.current.map((p, i) => ({
        '@type': 'ListItem', position: selection.offset + i + 1, name: p.title,
        url: origin + '/program/' + p.id,
      })),
    }
  }
  if (program) {
    const p = program
    entity.name = p.title
    entity.headline = p.title
    entity.about = { '@type': 'Thing', name: p.title }
    if (p.regions.length) entity.spatialCoverage = p.regions.map(name => ({ '@type': 'Place', name }))
    if (Number.isFinite(Date.parse(p.updated))) entity.dateModified = p.updated
    entity.citation = [...new Set([
      p.official?.url, p.details?.url, !p.secondary && p.url,
      ...(p.details?.links.map(link => link.url) ?? []),
    ].filter(Boolean))]
  }
  if (page.stories) {
    entity.mainEntity = {
      '@type': 'ItemList', name: 'Журнал Grantbrain', numberOfItems: page.stories.length,
      itemListElement: page.stories.map((post, i) => ({
        '@type': 'ListItem', position: i + 1, name: post.title, url: origin + post.path,
      })),
    }
  }
  if (page.story) {
    const post = page.story
    const publisher = { '@type': 'Organization', name: 'Grantbrain', url: origin + '/' }
    Object.assign(entity, {
      name: post.title, headline: post.title, mainEntityOfPage: url,
      articleSection: post.topic, author: publisher, publisher, datePublished: post.published,
      wordCount: post.words, image: origin + post.cover, citation: post.links.map(link => link.url),
      isPartOf: { '@type': 'CollectionPage', name: 'Журнал Grantbrain', url: origin + '/journal', isPartOf: site },
    })
  }
  const graph = [entity]
  if (breadcrumbs?.length) graph.push({
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Главная', item: origin + '/' },
      ...breadcrumbs.map((name, i) => ({
        '@type': 'ListItem', position: i + 2, name,
        item: i === breadcrumbs.length - 1 ? url : origin + (page.story ? '/journal' : '/catalog'),
      })),
    ],
  })
  // A registry entry can contain markup. Prevent it from terminating the JSON script.
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replaceAll('<', '\\u003c')
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />
}

export function PageMetadata(props: MetaProps) {
  // Keep the complete server document until both client providers are ready.
  useLayoutEffect(() => {
    document.getElementById('initial-page')?.remove()
    document.head.querySelectorAll('[data-initial-head]').forEach(node => node.remove())
  }, [])
  return <>
    <PageHead {...props} />
    <PageSchema {...props} />
  </>
}

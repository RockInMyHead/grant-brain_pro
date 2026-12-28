import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { publicCatalog } from '../server/admin.mjs'
import { connect } from '../server/database.mjs'
import { snapshot, catalogItems } from '../server/registry.mjs'
import { auditSite } from '../server/search-audit.mjs'
import { indexableProgram, listedStatuses, pageSize, prepareCatalog } from '../dist/server/server-render.js'

const origin = 'https://grantbrain.ru'
const template = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8')

// Run the real renderer on a small subset of the collected registry. The integration
// check in Chrome separately runs the worker on the full registry.
function sample() {
  const db = connect(':memory:')
  try {
    const data = publicCatalog(snapshot(db))
    const { programs } = prepareCatalog(data)
    const official = programs.find(p => indexableProgram(p) && p.details?.url)
    // Exercise the pre-enrichment path using a genuine raw index row, even
    // when every published card now has an official source.
    const raw = catalogItems(db.prepare(`SELECT m.*,f.secondary FROM registry.measures m
      JOIN registry.feeds f ON f.id=m.source WHERE f.secondary=1 AND m.archived=0`).all())
    const rawItem = raw.find(p => !p.details && p.id !== official?.id)
    const secondary = prepareCatalog({ ...data, items: [rawItem] }).programs[0]
    assert(official && secondary, 'Для теста нужны карточки с условиями и записи из индекса.')
    const selected = programs.filter(p => listedStatuses.includes(p.status)).slice(0, pageSize + 1)
    assert(selected.length > pageSize, 'Для теста нужны две страницы каталога.')
    const ids = new Set([official, secondary, ...selected].map(p => p.id))
    return {
      registry: { ...data, items: [...data.items.filter(p => ids.has(p.id) && p.id !== rawItem.id), rawItem], regions: data.regions.slice(0, 1) },
      official, secondary,
    }
  } finally {
    db.close()
  }
}

test('Аудит сверяет страницы из реального реестра, пагинацию, первоисточники и карту сайта', () => {
  const { registry, official, secondary } = sample()
  const progress = []
  const { pages, checks, site } = auditSite({
    snapshot: registry, template, origin, onProgress: (done, total) => progress.push([done, total]),
  })
  assert.deepEqual(progress[0], [0, pages.length])
  assert.deepEqual(progress.at(-1), [pages.length, pages.length])
  assert(progress.every(([done, total], i) => total === pages.length && (!i || done > progress[i - 1][0])))
  assert(site.every(s => s.ok))
  const lookup = new Map(pages.map(page => [page.path, page]))
  assert.equal(lookup.size, pages.length)
  assert.equal(pages.filter(page => page.kind === 'program').length, registry.items.length)
  assert(pages.every(page => page.title && page.description && page.headings.join() === '1,1,1'))
  assert(pages.every(page => page.canonical === origin + page.path))
  assert.equal(lookup.get('/').inSitemap, true)
  assert.equal(lookup.get('/journal').indexable, true)
  assert.equal(lookup.get('/catalog?page=2').inSitemap, false)
  assert.equal(lookup.get('/catalog?page=2').indexable, true)
  const linked = lookup.get('/program/' + official.id)
  assert(linked.indexable && linked.inSitemap)
  assert(linked.facts.includes('source') && linked.facts.includes('date'))
  const excluded = lookup.get('/program/' + secondary.id)
  assert(!excluded.indexable && !excluded.inSitemap)
  assert(!excluded.facts.includes('source') && !excluded.facts.includes('date'))
  assert.deepEqual(excluded.issues, [])
  assert.equal(excluded.excluded, listedStatuses.includes(secondary.status) ? 'details' : 'inactive')
  assert(pages.every(page => page.indexable === !page.excluded))
  for (const check of checks) {
    assert(check.tested > 0, check.id)
    assert.equal(check.failed, pages.filter(page => page.issues.includes(check.id)).length, check.id)
    if (check.severity === 'error') assert.equal(check.failed, 0, check.id)
  }
  const tested = id => checks.find(check => check.id === id).tested
  assert.equal(tested('itemList'), pages.filter(page => page.indexable && page.kind === 'catalog').length)
  assert.equal(tested('citation'), pages.filter(page => page.indexable && page.kind === 'program').length)
  assert.equal(tested('duplicateTitle'), pages.filter(page => page.indexable).length)
  assert.equal(tested('jsonld'), tested('duplicateTitle'))
})

test('Предпросмотр не подменяет домен и не превращает штатный noindex в ошибку', () => {
  const { registry } = sample()
  const { pages, checks, site } = auditSite({ snapshot: registry, template, origin: null })
  assert(site.some(item => !item.ok && item.detail.includes('PUBLIC_ORIGIN')))
  assert(pages.every(page => !page.indexable && page.excluded === 'preview' && !page.canonical && !page.issues.length))
  for (const check of checks.filter(c => ['jsonld', 'canonical', 'citation', 'itemList', 'freshness'].includes(c.id))) {
    assert.equal(check.tested, 0, check.id)
  }
})

test('Испорченный шаблон даёт адресные замечания о заголовках, дублях и JSON-LD', () => {
  const { registry } = sample()
  const broken = template
    .replace('<body>', '<body><h1 hidden>Grantbrain</h1>')
    .replace('</head>', '<script type="application/ld+json">{</script></head>')
    .replace('<head>', '<head><meta name="description" content="Grantbrain">')
  const { pages, checks } = auditSite({ snapshot: registry, template: broken, origin })
  assert(pages.some(page => page.indexable))
  assert(pages.every(page => page.headings.join() === '2,1,1'))
  for (const page of pages) {
    assert(page.issues.includes('headings') && page.issues.includes('description'))
    assert.equal(page.issues.includes('duplicateDescription'), page.indexable)
    assert.equal(page.issues.includes('jsonld'), page.indexable)
  }
  assert.equal(checks.find(c => c.id === 'headings').failed, pages.length)
})

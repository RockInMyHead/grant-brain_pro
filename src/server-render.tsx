import { renderToStaticMarkup } from 'react-dom/server'
import { Header } from './Header'
import { CatalogProvider, SessionProvider, type CatalogState } from './shared'
import { PageHead, PageSchema, resolvePage, robotsFor } from './PublicPage'

export { prepareCatalog, types as programTypes } from './registry'
export { listedStatuses, pageSize, types as categoryNames } from './Catalog'
export { indexableProgram } from './PublicPage'

export function renderPage(path: string, query: URLSearchParams, data: CatalogState, origin: string) {
  const page = resolvePage(path, query, data, [])
  const head = renderToStaticMarkup(<PageHead page={page} origin={origin} />)
  const body = renderToStaticMarkup(
    <div id="initial-page" className={path === '/' ? 'site home-site' : 'site'}>
      <SessionProvider>
        <CatalogProvider initial={data}>
          <Header path={path} savedOnly={false} />
          {page.content}
        </CatalogProvider>
      </SessionProvider>
      <PageSchema page={page} origin={origin} />
    </div>,
  )
  return { head, body, code: page.status ?? 200, robots: robotsFor(page, origin) }
}

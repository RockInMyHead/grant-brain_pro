export function readRoute() {
  if (!location.hash.startsWith('#/')) return location.pathname + location.search
  const route = location.hash.slice(1)
  if (/^\/applications\/?(?:\?|$)/.test(route)) return '/catalog'
  const legacyProgram = route.match(/^\/apply\/([a-z0-9-]+)\/?(?:\?|$)/)
  if (legacyProgram) return '/program/' + legacyProgram[1]
  return /^\/(about|sources)\/?(?:\?|$)/.test(route) ? '/journal' : route
}

export function isJournal(path: string) {
  return path === '/journal' || /^\/journal\/[a-z0-9-]+$/.test(path)
}

export function isPublicRoute(route: string) {
  const [path] = route.split('?', 1)
  return (
    path === '/' || path === '/podbor' || path === '/catalog' || isJournal(path) || /^\/program\/[a-z0-9-]+$/.test(path)
  )
}

export function isAdminRoute(route: string) {
  const [path] = route.split('?', 1)
  return path === '/admin'
}

export function isPathRoute(route: string) {
  return isPublicRoute(route) || isAdminRoute(route)
}

export function routeHref(route: string) {
  return isPathRoute(route) ? route : '#' + route
}

export function navigate(route: string, replace = false) {
  if (!isPathRoute(route)) {
    if (replace) location.replace('#' + route)
    else location.hash = route
    return
  }
  if (replace) history.replaceState(history.state, '', route)
  else history.pushState(null, '', route)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

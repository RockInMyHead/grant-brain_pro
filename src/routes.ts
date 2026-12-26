export function readRoute() {
  const route = location.hash.startsWith('#/') ? location.hash.slice(1) : location.pathname + location.search
  return /^\/(about|sources)\/?(?:\?|$)/.test(route) ? '/journal' : route
}

export function isJournal(path: string) {
  return path === '/journal' || /^\/journal\/[a-z0-9-]+$/.test(path)
}

export function isPublicRoute(route: string) {
  const [path] = route.split('?', 1)
  return (
    path === '/' || path === '/catalog' || isJournal(path) || /^\/program\/[a-z0-9-]+$/.test(path)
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

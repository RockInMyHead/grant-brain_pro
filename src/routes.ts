export function readRoute() {
  return location.hash.startsWith('#/') ? location.hash.slice(1) : location.pathname + location.search
}

export function isPublicRoute(route: string) {
  const [path] = route.split('?', 1)
  return (
    path === '/' || path === '/catalog' || path === '/about' || /^\/program\/[a-z0-9-]+$/.test(path)
  )
}

export function routeHref(route: string) {
  return isPublicRoute(route) ? route : '#' + route
}

export function navigate(route: string, replace = false) {
  if (!isPublicRoute(route)) {
    if (replace) location.replace('#' + route)
    else location.hash = route
    return
  }
  if (replace) history.replaceState(history.state, '', route)
  else history.pushState(null, '', route)
  window.dispatchEvent(new PopStateEvent('popstate'))
}

export function adminEmails() {
  return (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
}

export function isAdmin(user) {
  return Boolean(user?.email && adminEmails().includes(String(user.email).toLowerCase()))
}

export function isDashboardAdmin(user) {
  return Boolean(isAdmin(user) && user.email_verified && user.admin_verified_at && user.session_verified_at)
}

export function publicCatalog(snapshot) {
  return {
    ...snapshot,
    feeds: (snapshot.feeds || []).map((feed) => ({
      id: feed.id,
      name: feed.name,
      url: feed.url,
      secondary: feed.secondary,
    })),
    runs: [],
  }
}

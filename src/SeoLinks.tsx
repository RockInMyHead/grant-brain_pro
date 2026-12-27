import './seo-links.css'

// Keep the list in one place so headings and internal links stay aligned with the catalog filters.
const categoryNames = ['Гранты', 'Субсидии', 'Займы и кредиты', 'Акселераторы', 'Другие меры']
const listedStatuses = ['open', 'upcoming', 'unknown']
const programTypes = ['Грант', 'Субсидия', 'Займ', 'Акселератор', 'Поддержка']
const regionPath = (region: string) => '/catalog?' + new URLSearchParams({ region })

export function browseCollections(programs: { status?: string; type: string; regions: string[] }[]) {
  const kinds = new Set<number>()
  const regions = new Map<string, number>()
  for (const p of programs) {
    if (p.status && !listedStatuses.includes(p.status)) continue
    const index = programTypes.indexOf(p.type)
    if (categoryNames[index]) kinds.add(index)
    for (const region of p.regions) {
      if (region && region !== 'Регион не указан') regions.set(region, (regions.get(region) ?? 0) + 1)
    }
  }
  const topRegions = [...regions].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ru')).slice(0, 6)
  return [
    ...[...kinds].map(index => ({ href: '/catalog?kind=' + index, label: categoryNames[index] + ' для бизнеса' })),
    ...topRegions.map(([region]) => ({ href: regionPath(region), label: 'Поддержка бизнеса — ' + region })),
  ]
}

export function relatedCatalogLinks(programs: { type: string; regions: string[] }[]) {
  const program = programs[0]
  if (!program) return []
  const index = programTypes.indexOf(program.type)
  const region = program.regions.find(name => name && name !== 'Регион не указан')
  return [
    ...(categoryNames[index] ? [{ href: '/catalog?kind=' + index, label: categoryNames[index] + ' для бизнеса' }] : []),
    ...(region ? [{ href: regionPath(region), label: 'Поддержка бизнеса — ' + region }] : []),
  ]
}

export function SeoLinks({ title, links, className = 'seo-related' }: {
  title: string; links: { href: string; label: string }[]; className?: string
}) {
  if (!links.length) return null
  return (
    <nav className={className} aria-label={title}>
      <p className="seo-related-title">{title}</p>
      <ul>{links.map(link => <li key={link.href}><a href={link.href}>{link.label}</a></li>)}</ul>
    </nav>
  )
}

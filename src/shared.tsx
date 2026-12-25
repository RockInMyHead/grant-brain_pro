import { useCatalog } from './registry'
export * from './registry'
import { useSession } from './session'
export * from './session'
import { glyphs } from './glyphs'
import artwork from './assets/programs.png'
export { default as sky } from './assets/sky.png'

export function Icon({ name, size = 22 }: { name: keyof typeof glyphs; size?: number }) {
  return (
    <span className="material-symbols-rounded gb-icon" aria-hidden="true" style={{ fontSize: size }}>
      {glyphs[name]}
    </span>
  )
}

// The Figma asset is one contact sheet with three equal horizontal strips.
export function Artwork({ index, compact = false }: { index: number; compact?: boolean }) {
  return (
    <span className={'gb-art' + (compact ? ' gb-compact' : '')} aria-hidden="true">
      <img
        src={artwork}
        alt=""
        draggable={false}
        style={{
          transform:
            'translate(' + (compact ? '-70.5%' : '0') + ', -' + ((index + 0.5) * 100) / 3 + '%)',
        }}
      />
    </span>
  )
}

export function Bookmark({ id }: { id: string }) {
  const { programs } = useCatalog()
  const { saved, toggle } = useSession()
  const on = saved.includes(id)
  const label =
    (on ? 'Убрать из избранного' : 'Добавить в избранное') +
    ' — ' +
    programs.find((p) => p.id === id)?.title
  return (
    <button
      className="gb-bookmark"
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={on}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        toggle(id)
      }}
    >
      <Icon name="bookmark" size={24} />
    </button>
  )
}

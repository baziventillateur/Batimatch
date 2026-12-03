import { useEffect, useId, useRef, useState } from 'react'
import { MapPin, MapPinOff } from 'lucide-react'
import { searchAddress, type Place } from '../lib/geo'
import { cx } from './ui'

export interface GeoAddress {
  address: string
  lat: number | null
  lng: number | null
}

/** Saisie d'adresse avec suggestions de la Base Adresse Nationale ; la position est retenue au choix d'une suggestion. */
export default function AddressField({
  id,
  value,
  onChange,
  placeholder = 'Ex. 12 rue de la Gare, 95100 Argenteuil',
  autoFocus,
}: {
  id: string
  value: GeoAddress
  onChange: (v: GeoAddress) => void
  placeholder?: string
  autoFocus?: boolean
}) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<Place[]>([])
  const [active, setActive] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const typed = useRef(false)

  useEffect(() => {
    if (!typed.current) return
    const q = value.address
    if (q.trim().length < 3) {
      setItems([])
      return
    }
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      searchAddress(q, ctrl.signal)
        .then((r) => {
          setItems(r)
          setActive(0)
          setOpen(r.length > 0)
          setError(null)
        })
        .catch((e) => {
          if ((e as Error).name !== 'AbortError') setError((e as Error).message)
        })
    }, 250)
    return () => {
      clearTimeout(t)
      ctrl.abort()
    }
  }, [value.address])

  const pick = (p: Place) => {
    typed.current = false
    onChange({ address: p.label, lat: p.lat, lng: p.lng })
    setOpen(false)
  }

  const located = value.lat != null && value.lng != null

  return (
    <div className="relative">
      <input
        id={id}
        className="field w-full pr-9"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        autoFocus={autoFocus}
        placeholder={placeholder}
        value={value.address}
        onChange={(e) => {
          typed.current = true
          onChange({ address: e.target.value, lat: null, lng: null })
        }}
        onFocus={() => items.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!open || !items.length) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setActive((a) => (a + 1) % items.length)
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((a) => (a - 1 + items.length) % items.length)
          } else if (e.key === 'Enter') {
            e.preventDefault()
            pick(items[active])
          } else if (e.key === 'Escape') setOpen(false)
        }}
      />
      <span className={cx('pointer-events-none absolute top-1/2 right-3 -translate-y-1/2', located ? 'text-good' : 'text-ink-3')} title={located ? 'Adresse localisée' : 'Choisissez une suggestion pour localiser l’adresse'}>
        {located ? <MapPin size={16} /> : <MapPinOff size={16} />}
      </span>
      {open && (
        <ul id={listId} role="listbox" className="absolute top-full right-0 left-0 z-30 mt-1 overflow-hidden rounded-md border border-line bg-sheet shadow-[var(--shadow-2)]">
          {items.map((p, i) => (
            <li
              key={`${p.label}-${i}`}
              role="option"
              aria-selected={i === active}
              className={cx('flex cursor-pointer items-center gap-2 px-3 py-2 text-[0.875rem]', i === active && 'bg-plan-soft')}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(p)
              }}
              onMouseEnter={() => setActive(i)}
            >
              <MapPin size={14} className="shrink-0 text-ink-3" />
              <span className="truncate">{p.label}</span>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="mt-1 text-[0.8125rem] text-bad">{error}</p>}
    </div>
  )
}

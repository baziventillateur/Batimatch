import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Crosshair, ExternalLink, House, Layers, X } from 'lucide-react'
import { AttributionControl, LngLatBounds, Map as MlMap, Marker, NavigationControl, setWorkerUrl, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import { api, errorMessage } from '../data'
import { useAuth } from '../data/auth'
import { toProfile } from '../data/rows'
import type { ProjectListItem } from '../data/backend'
import { daysUntil, fmtDate } from '../lib/format'
import { cityOf, distanceKm, fmtKm } from '../lib/geo'
import AddressField, { type GeoAddress } from '../components/AddressField'
import { Button, CompanyLogo, Spinner, cx } from '../components/ui'

setWorkerUrl(workerUrl)

/**
 * Carte des chantiers (côté entreprise) : la base de l'entreprise au centre,
 * chaque consultation placée à l'adresse de son chantier, cadrage automatique
 * (France entière ou une seule région selon l'étendue des projets).
 * Fond : tuiles OpenStreetMap servies par OpenFreeMap (sans clé), contours des
 * départements IGN (france-geojson), géocodage Géoplateforme.
 */

type Tone = 'urgent' | 'open' | 'sent' | 'closed'

interface Mission {
  id: string
  name: string
  buyer: string
  logo: string | null
  address: string
  lat: number | null
  lng: number | null
  lots: number
  due: string | null
  days: number | null
  km: number | null
  tone: Tone
  dep: string | null
}

const OFM = 'https://tiles.openfreemap.org'
const FRANCE: [number, number] = [2.45, 46.6]
const C = {
  ground: '#0b1826',
  land: '#10233a',
  landHi: '#16304d',
  border: '#2f5d8a',
  water: '#071220',
  road: '#28507a',
  label: '#9fb9d4',
  raised: '#1f4f80',
  beacon: '#f8e04e',
  urgent: '#ff8a3d',
  sent: '#4fc48c',
}

const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

// ————————————————————————— Géométrie —————————————————————————

type Ring = [number, number][]
interface DepFeature {
  properties: { code: string; nom: string }
  geometry: { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] }
}

function inRing(pt: [number, number], ring: Ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function depOf(lng: number, lat: number, deps: DepFeature[]): string | null {
  const pt: [number, number] = [lng, lat]
  for (const f of deps) {
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
    if (polys.some((rings) => inRing(pt, rings[0]) && !rings.slice(1).some((h) => inRing(pt, h)))) return f.properties.code
  }
  return null
}

/** Trajectoire courbe entre la base et un chantier */
function arc(a: [number, number], b: [number, number]): [number, number][] {
  const mx = (a[0] + b[0]) / 2
  const my = (a[1] + b[1]) / 2
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const cx2 = mx - dy * 0.22
  const cy2 = my + dx * 0.22
  const pts: [number, number][] = []
  for (let i = 0; i <= 40; i++) {
    const t = i / 40
    const u = 1 - t
    pts.push([u * u * a[0] + 2 * u * t * cx2 + t * t * b[0], u * u * a[1] + 2 * u * t * cy2 + t * t * b[1]])
  }
  return pts
}

// ————————————————————————— Style de carte —————————————————————————

function buildStyle(): StyleSpecification {
  return {
    version: 8,
    glyphs: `${OFM}/fonts/{fontstack}/{range}.pbf`,
    projection: { type: 'globe' },
    sky: {
      'sky-color': '#081322',
      'horizon-color': '#1a4470',
      'fog-color': C.ground,
      'sky-horizon-blend': 0.5,
      'horizon-fog-blend': 0.85,
      'fog-ground-blend': 0.92,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 6, 0.6, 9, 0],
    },
    sources: {
      ofm: { type: 'vector', url: `${OFM}/planet` },
      deps: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
      arcs: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': C.ground } },
      { id: 'land', type: 'fill', source: 'ofm', 'source-layer': 'landcover', paint: { 'fill-color': C.land, 'fill-opacity': 0.4 } },
      { id: 'deps-fill', type: 'fill', source: 'deps', paint: { 'fill-color': C.land, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 5, 0.95, 12, 0.6] } },
      { id: 'water', type: 'fill', source: 'ofm', 'source-layer': 'water', paint: { 'fill-color': C.water } },
      {
        id: 'roads-major',
        type: 'line',
        source: 'ofm',
        'source-layer': 'transportation',
        minzoom: 6,
        filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], true, false],
        paint: { 'line-color': C.road, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.4, 12, 2.4], 'line-opacity': 0.8 },
      },
      {
        id: 'roads-minor',
        type: 'line',
        source: 'ofm',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: ['match', ['get', 'class'], ['secondary', 'tertiary', 'minor', 'street'], true, false],
        paint: { 'line-color': C.road, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.4, 16, 3], 'line-opacity': 0.55 },
      },
      { id: 'deps-line', type: 'line', source: 'deps', paint: { 'line-color': C.border, 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.6, 9, 1.4], 'line-opacity': 0.9 } },
      {
        id: 'deps-raised',
        type: 'fill-extrusion',
        source: 'deps',
        filter: ['>', ['coalesce', ['get', 'n'], 0], 0],
        paint: {
          'fill-extrusion-color': C.raised,
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 4, ['*', ['coalesce', ['get', 'n'], 0], 9000], 8, ['*', ['coalesce', ['get', 'n'], 0], 2200], 10.5, 0],
          'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.82, 10.5, 0],
          'fill-extrusion-vertical-gradient': true,
        },
      },
      {
        id: 'buildings',
        type: 'fill-extrusion',
        source: 'ofm',
        'source-layer': 'building',
        minzoom: 13,
        paint: {
          'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 6], 0, '#173352', 40, '#2a5c8f'],
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': 0.85,
        },
      },
      {
        id: 'arcs-glow',
        type: 'line',
        source: 'arcs',
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': 7, 'line-blur': 6, 'line-opacity': 0.35 },
      },
      {
        id: 'arcs-dash',
        type: 'line',
        source: 'arcs',
        paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-dasharray': [0, 4, 3] },
      },
      {
        id: 'places',
        type: 'symbol',
        source: 'ofm',
        'source-layer': 'place',
        minzoom: 5,
        filter: ['match', ['get', 'class'], ['city', 'town'], true, false],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 5, 10, 12, 14],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.08,
        },
        paint: { 'text-color': C.label, 'text-halo-color': C.ground, 'text-halo-width': 1.4, 'text-opacity': 0.75 },
      },
    ],
  }
}

// La séquence de pointillés qui fait « défiler » les trajectoires (exemple officiel MapLibre « animate a line »)
const DASHES: number[][] = [
  [0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0],
  [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5],
]

const HOUSE_SVG =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/></svg>'

const toneColor = (t: Tone) => (t === 'urgent' ? C.urgent : t === 'sent' ? C.sent : t === 'closed' ? '#6f8193' : C.beacon)

function dueText(m: Mission) {
  if (m.days == null) return 'Sans date'
  if (m.days < 0) return 'Clos'
  if (m.days === 0) return 'Aujourd’hui'
  return `J-${m.days}`
}

// ————————————————————————— Page —————————————————————————

export default function MissionMapPage() {
  const nav = useNavigate()
  const { profile, setProfile, userId } = useAuth()
  const [items, setItems] = useState<ProjectListItem[] | null>(null)
  const [deps, setDeps] = useState<DepFeature[]>([])
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [placing, setPlacing] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MlMap | null>(null)
  const markersRef = useRef<Marker[]>([])
  const stripRef = useRef<HTMLDivElement>(null)
  const introDone = useRef(false)

  const home = profile?.lat != null && profile?.lng != null ? { lat: profile.lat, lng: profile.lng } : null

  useEffect(() => {
    api.listProjects().then(setItems, (e) => setError(errorMessage(e)))
    fetch(`${import.meta.env.BASE_URL}geo/departements.geojson`)
      .then((r) => r.json())
      .then((g: { features: DepFeature[] }) => setDeps(g.features))
      .catch(() => setDeps([]))
  }, [])

  const missions = useMemo<Mission[]>(() => {
    if (!items) return []
    return items
      .filter((it) => it.project.owner_id !== userId)
      .map((it) => {
        const p = it.project
        const upcoming = it.lots.map((l) => l.due_date).filter((d): d is string => !!d).sort()
        const next = upcoming.find((d) => (daysUntil(d) ?? -1) >= 0) ?? upcoming[upcoming.length - 1] ?? null
        const days = next ? daysUntil(next) : null
        const mine = it.offers.filter((o) => o.company_id === userId && o.status === 'submitted').length
        const located = p.lat != null && p.lng != null
        const tone: Tone = mine > 0 && mine >= it.lots.length ? 'sent' : days != null && days < 0 ? 'closed' : days != null && days <= 7 ? 'urgent' : 'open'
        return {
          id: p.id,
          name: p.name,
          buyer: it.owner?.company_name?.trim() || 'Acheteur',
          logo: it.owner?.logo_url ?? null,
          address: p.address ?? '',
          lat: p.lat ?? null,
          lng: p.lng ?? null,
          lots: it.lots.length,
          due: next,
          days,
          km: located && home ? distanceKm(home, { lat: p.lat!, lng: p.lng! }) : null,
          tone,
          dep: located && deps.length ? depOf(p.lng!, p.lat!, deps) : null,
        }
      })
      .sort((a, b) => rank(a) - rank(b) || (a.days ?? 999) - (b.days ?? 999) || (a.km ?? 1e6) - (b.km ?? 1e6))
  }, [items, userId, home?.lat, home?.lng, deps]) // eslint-disable-line react-hooks/exhaustive-deps

  const placed = missions.filter((m) => m.lat != null && m.lng != null)
  const urgent = missions.filter((m) => m.tone === 'urgent').length
  const nearest = placed.reduce<number | null>((min, m) => (m.km != null && (min == null || m.km < min) ? m.km : min), null)

  // ——— Création de la carte ———
  useEffect(() => {
    if (!boxRef.current) return
    const map = new MlMap({
      container: boxRef.current,
      style: buildStyle(),
      center: FRANCE,
      zoom: reduced() ? 5 : 1.6,
      pitch: 0,
      attributionControl: false,
      maxPitch: 75,
    })
    map.addControl(new AttributionControl({ compact: true, customAttribution: 'Départements © IGN, france-geojson' }), 'bottom-right')
    map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right')
    // « style.load » plutôt que « load » : la carte reste utilisable même si le fond OpenFreeMap ne répond pas
    map.once('style.load', () => setReady(true))
    mapRef.current = map
    return () => {
      markersRef.current.forEach((m) => m.remove())
      map.remove()
      mapRef.current = null
    }
  }, [])

  // ——— Départements : ceux qui portent des chantiers s'élèvent ———
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || !deps.length) return
    const count = new Map<string, number>()
    for (const m of placed) if (m.dep) count.set(m.dep, (count.get(m.dep) ?? 0) + 1)
    ;(map.getSource('deps') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: deps.map((f) => ({ type: 'Feature', geometry: f.geometry, properties: { ...f.properties, n: count.get(f.properties.code) ?? 0 } })),
    } as Parameters<GeoJSONSource["setData"]>[0])
  }, [ready, deps, placed.map((m) => m.dep).join()]) // eslint-disable-line react-hooks/exhaustive-deps

  // ——— Cadrage : toute la France ou une région, selon l'étendue des points ———
  const fitAll = useCallback(
    (intro = false) => {
      const map = mapRef.current
      if (!map) return
      const pts: [number, number][] = placed.map((m) => [m.lng!, m.lat!])
      if (home) pts.push([home.lng, home.lat])
      const strip = stripRef.current?.offsetHeight ?? 150
      const padding = { top: 96, bottom: strip + 36, left: 48, right: 64 }
      const dur = reduced() ? 0 : intro ? 3200 : 1400
      if (!pts.length) {
        map.flyTo({ center: FRANCE, zoom: 5, pitch: 35, bearing: 0, duration: dur })
        return
      }
      if (pts.length === 1) {
        map.flyTo({ center: pts[0], zoom: 11.5, pitch: 55, bearing: -18, duration: dur, padding })
        return
      }
      const b = pts.reduce((acc, p) => acc.extend(p), new LngLatBounds(pts[0], pts[0]))
      const cam = map.cameraForBounds(b, { padding, maxZoom: 11.5 })
      if (!cam) return
      map.flyTo({ ...cam, pitch: 48, bearing: -14, duration: dur, curve: 1.5, essential: !intro })
    },
    [placed.map((m) => m.id).join(), home?.lat, home?.lng], // eslint-disable-line react-hooks/exhaustive-deps
  )

  useEffect(() => {
    if (!ready || !items || introDone.current) return
    introDone.current = true
    const t = setTimeout(() => fitAll(true), reduced() ? 0 : 400)
    return () => clearTimeout(t)
  }, [ready, items, fitAll])

  // ——— Marqueurs : la base et les chantiers ———
  const selectRef = useRef<(id: string) => void>(() => {})
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    markersRef.current.forEach((m) => m.remove())
    markersRef.current = []

    if (home) {
      const el = document.createElement('div')
      el.className = 'mm-home'
      el.innerHTML = `<span class="mm-radar"></span><span class="mm-house">${HOUSE_SVG}</span><span class="mm-home-tag">Ma base</span>`
      markersRef.current.push(new Marker({ element: el, anchor: 'center' }).setLngLat([home.lng, home.lat]).addTo(map))
    }
    placed.forEach((m, i) => {
      const el = document.createElement('button')
      el.type = 'button'
      el.className = 'mm-beacon'
      el.dataset.tone = m.tone
      el.dataset.id = m.id
      el.style.setProperty('--mm-delay', `${reduced() ? 0 : 3.2 + i * 0.12}s`)
      el.setAttribute('aria-label', `${m.name}, ${m.buyer}${m.km != null ? `, à ${fmtKm(m.km)}` : ''}`)
      el.innerHTML = `<span class="mm-ring"></span><span class="mm-stem"></span><span class="mm-pin"><i>${m.lots}</i></span><span class="mm-tag"></span>`
      ;(el.querySelector('.mm-tag') as HTMLElement).textContent = m.km != null ? `${m.name} · ${fmtKm(m.km)}` : m.name
      el.addEventListener('click', (e) => {
        e.stopPropagation()
        selectRef.current(m.id)
      })
      markersRef.current.push(new Marker({ element: el, anchor: 'bottom' }).setLngLat([m.lng!, m.lat!]).addTo(map))
    })

    const src = map.getSource('arcs') as GeoJSONSource | undefined
    src?.setData({
      type: 'FeatureCollection',
      features: home
        ? placed.map((m) => ({
            type: 'Feature',
            properties: { id: m.id, color: toneColor(m.tone) },
            geometry: { type: 'LineString', coordinates: arc([home.lng, home.lat], [m.lng!, m.lat!]) },
          }))
        : [],
    } as Parameters<GeoJSONSource["setData"]>[0])
  }, [ready, placed.map((m) => `${m.id}${m.tone}${m.km}`).join(), home?.lat, home?.lng]) // eslint-disable-line react-hooks/exhaustive-deps

  // ——— Trajectoires qui défilent ———
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || reduced()) return
    let step = 0
    let last = 0
    let raf = 0
    const tick = (t: number) => {
      if (t - last > 70) {
        last = t
        step = (step + 1) % DASHES.length
        if (map.getLayer('arcs-dash')) map.setPaintProperty('arcs-dash', 'line-dasharray', DASHES[step])
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [ready])

  // ——— Sélection d'un chantier : survol en 3D ———
  const select = useCallback(
    (id: string) => {
      setSelected(id)
      const m = missions.find((x) => x.id === id)
      const map = mapRef.current
      document.querySelectorAll<HTMLElement>('.mm-beacon').forEach((el) => el.classList.toggle('is-on', el.dataset.id === id))
      document.getElementById(`mm-card-${id}`)?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', inline: 'center', block: 'nearest' })
      if (!map || !m || m.lat == null || m.lng == null) return
      const strip = stripRef.current?.offsetHeight ?? 150
      const idx = placed.findIndex((x) => x.id === id)
      map.flyTo({
        center: [m.lng, m.lat],
        zoom: 14.6,
        pitch: 62,
        bearing: -30 + (idx % 4) * 20,
        padding: { top: 60, bottom: strip + 20, left: 0, right: 0 },
        duration: reduced() ? 0 : 2400,
        curve: 1.6,
      })
    },
    [missions, placed],
  )
  useEffect(() => {
    selectRef.current = select
  }, [select])

  // Clavier : flèches pour passer d'un chantier à l'autre, Échap pour quitter
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea')) return
      if (e.key === 'Escape') nav('/')
      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && missions.length) {
        const i = missions.findIndex((m) => m.id === selected)
        const n = e.key === 'ArrowRight' ? (i + 1) % missions.length : (i - 1 + missions.length) % missions.length
        select(missions[n].id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [missions, selected, select, nav])

  // Les contrôles de la carte restent au-dessus du bandeau, quelle que soit sa hauteur
  useEffect(() => {
    const el = stripRef.current
    if (!el) return
    const ro = new ResizeObserver(() => el.parentElement?.style.setProperty('--mm-strip', `${el.offsetHeight + 8}px`))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const overview = () => {
    setSelected(null)
    document.querySelectorAll('.mm-beacon.is-on').forEach((el) => el.classList.remove('is-on'))
    fitAll()
  }

  const baseCity = profile?.address ? cityOf(profile.address) : null

  // Rendu dans <body> : le conteneur animé de la page casserait le plein écran
  return createPortal(
    <div className="mm-root" role="dialog" aria-modal="true" aria-label="Carte des chantiers">
      {/* Position en ligne : la feuille de MapLibre impose « position: relative » au conteneur */}
      <div ref={boxRef} style={{ position: 'absolute', inset: 0 }} />
      <div className="mm-vignette" aria-hidden />

      {/* ——— En-tête ——— */}
      <header className="mm-hud mm-hud-top">
        <Link to="/" className="mm-chip mm-chip-btn" aria-label="Quitter la carte">
          <X size={16} />
        </Link>
        <div className="min-w-0">
          <p className="font-title text-[1.25rem] leading-none font-bold sm:text-[1.5rem]">Carte des chantiers</p>
          <button type="button" className="mm-base" onClick={() => setPlacing(true)}>
            <House size={13} /> {baseCity ? `Base : ${baseCity}` : 'Placer ma base'}
          </button>
        </div>
        <div className="ml-auto hidden gap-1.5 sm:flex">
          <span className="mm-stat">
            <b>{missions.length}</b> consultation{missions.length > 1 ? 's' : ''}
          </span>
          {urgent > 0 && (
            <span className="mm-stat is-urgent">
              <b>{urgent}</b> à rendre sous 7 jours
            </span>
          )}
          {nearest != null && (
            <span className="mm-stat">
              Plus proche <b>{fmtKm(nearest)}</b>
            </span>
          )}
        </div>
      </header>

      {/* ——— Base à placer ——— */}
      {(placing || (items && !home && !error)) && (
        <BasePanel
          initial={{ address: profile?.address ?? '', lat: profile?.lat ?? null, lng: profile?.lng ?? null }}
          onClose={() => setPlacing(false)}
          dismissable={!!home || placing}
          onSave={async (g) => {
            if (!profile) return
            const row = await api.updateProfile(profile.id, { address: g.address, lat: g.lat, lng: g.lng })
            setProfile(toProfile(row))
            setPlacing(false)
            setTimeout(() => fitAll(), 50)
          }}
        />
      )}

      {error && <p className="mm-toast">{error}</p>}
      {!items && !error && (
        <p className="mm-toast">
          <Spinner /> Chargement des chantiers…
        </p>
      )}

      {/* ——— Bandeau des consultations ——— */}
      <section ref={stripRef} className="mm-hud mm-strip" aria-label="Consultations">
        <div className="mb-2 flex items-center gap-2 px-1">
          <button type="button" className="mm-chip mm-chip-btn" onClick={overview} title="Vue d’ensemble">
            <Layers size={15} /> <span className="hidden sm:inline">Vue d’ensemble</span>
          </button>
          {home && (
            <button
              type="button"
              className="mm-chip mm-chip-btn"
              title="Centrer sur ma base"
              onClick={() => mapRef.current?.flyTo({ center: [home.lng, home.lat], zoom: 13.5, pitch: 55, duration: reduced() ? 0 : 1800 })}
            >
              <Crosshair size={15} /> <span className="hidden sm:inline">Ma base</span>
            </button>
          )}
          <span className="ml-auto text-[0.75rem] text-[#9fb9d4] max-sm:hidden">Flèches ← → pour passer d’un chantier à l’autre</span>
          <div className="flex gap-1 sm:hidden">
            <button type="button" className="mm-chip mm-chip-btn" aria-label="Chantier précédent" onClick={() => missions.length && select(missions[(missions.findIndex((m) => m.id === selected) - 1 + missions.length) % missions.length].id)}>
              <ChevronLeft size={15} />
            </button>
            <button type="button" className="mm-chip mm-chip-btn" aria-label="Chantier suivant" onClick={() => missions.length && select(missions[(missions.findIndex((m) => m.id === selected) + 1) % missions.length].id)}>
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
        {items && missions.length === 0 && <p className="mm-card mm-empty">Aucune consultation pour l’instant : saisissez le code transmis par un acheteur depuis « Mes consultations ».</p>}
        <div className="mm-cards">
          {missions.map((m) => (
            <article
              key={m.id}
              id={`mm-card-${m.id}`}
              className={cx('mm-card', selected === m.id && 'is-on')}
              data-tone={m.tone}
              tabIndex={0}
              onClick={() => select(m.id)}
              onKeyDown={(e) => e.key === 'Enter' && select(m.id)}
            >
              <div className="flex items-center gap-2">
                <CompanyLogo name={m.buyer} url={m.logo} size={28} />
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-[0.9375rem] leading-tight font-semibold">{m.name}</h3>
                  <p className="truncate text-[0.75rem] text-[#9fb9d4]">{m.buyer}</p>
                </div>
              </div>
              <div className="mt-2 flex items-end justify-between gap-2">
                <span className="mm-countdown" title={m.due ? `Remise le ${fmtDate(m.due)}` : undefined}>
                  {dueText(m)}
                </span>
                <span className="text-right text-[0.75rem] leading-tight text-[#c9d7e6]">
                  {m.lat == null ? 'Adresse non renseignée' : m.km != null ? `à ${fmtKm(m.km)}` : cityOf(m.address)}
                  <br />
                  {m.lots} lot{m.lots > 1 ? 's' : ''}
                  {m.tone === 'sent' && ', offre envoyée'}
                </span>
              </div>
              {selected === m.id && (
                <Button size="sm" variant="primary" className="mt-2 w-full justify-center" icon={<ExternalLink size={14} />} onClick={() => nav(`/p/${m.id}`)}>
                  Ouvrir la consultation
                </Button>
              )}
            </article>
          ))}
        </div>
      </section>
    </div>,
    document.body,
  )
}

const rank = (m: Mission) => (m.tone === 'urgent' ? 0 : m.tone === 'open' ? 1 : m.tone === 'sent' ? 2 : 3)

function BasePanel({ initial, onSave, onClose, dismissable }: { initial: GeoAddress; onSave: (g: GeoAddress) => Promise<void>; onClose: () => void; dismissable: boolean }) {
  const [g, setG] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="mm-hud mm-base-panel">
      <div className="flex items-start gap-2">
        <span className="mm-house-static">
          <House size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Placez votre base</p>
          <p className="text-[0.8125rem] text-[#9fb9d4]">L’adresse de votre entreprise : les chantiers se placent autour, avec leur distance.</p>
        </div>
        {dismissable && (
          <button type="button" className="text-[#9fb9d4] hover:text-white" aria-label="Fermer" onClick={onClose}>
            <X size={16} />
          </button>
        )}
      </div>
      <div className="mm-light mt-2.5">
        <AddressField id="mm-base" value={g} onChange={setG} autoFocus />
      </div>
      {error && <p className="mt-1 text-[0.8125rem] text-[#ff9b8f]">{error}</p>}
      <Button
        size="sm"
        variant="primary"
        className="mt-2.5 w-full justify-center"
        disabled={busy || g.lat == null}
        onClick={async () => {
          setBusy(true)
          setError(null)
          try {
            await onSave({ ...g, address: g.address.trim() })
          } catch (e) {
            setError(errorMessage(e))
          } finally {
            setBusy(false)
          }
        }}
      >
        {busy && <Spinner />} {g.lat == null ? 'Choisissez une adresse dans la liste' : 'Installer ma base ici'}
      </Button>
    </div>
  )
}

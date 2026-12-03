/**
 * Géocodage des adresses françaises par le service de la Géoplateforme (IGN),
 * successeur de l'API Adresse de la Base Adresse Nationale : gratuit, sans clé.
 * https://geoservices.ign.fr/documentation/services/services-geoplateforme/geocodage
 */
const GEOCODE = 'https://data.geopf.fr/geocodage/search'

export interface Place {
  label: string
  city: string
  postcode: string
  lat: number
  lng: number
}

interface Feature {
  geometry: { coordinates: [number, number] }
  properties: { label: string; city?: string; postcode?: string; type?: string }
}

export async function searchAddress(q: string, signal?: AbortSignal): Promise<Place[]> {
  const query = q.trim()
  if (query.length < 3) return []
  const url = `${GEOCODE}?q=${encodeURIComponent(query)}&autocomplete=1&limit=5&index=address`
  let res: Response
  try {
    res = await fetch(url, { signal })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new Error('Recherche d’adresse indisponible : vérifiez votre connexion.')
  }
  if (!res.ok) throw new Error('Recherche d’adresse indisponible pour le moment.')
  const data = (await res.json()) as { features?: Feature[] }
  return (data.features ?? []).map((f) => ({
    label: f.properties.label,
    city: f.properties.city ?? '',
    postcode: f.properties.postcode ?? '',
    lng: f.geometry.coordinates[0],
    lat: f.geometry.coordinates[1],
  }))
}

/** Distance à vol d'oiseau, en kilomètres */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

export const fmtKm = (km: number) => (km < 10 ? `${km.toFixed(1).replace('.', ',')} km` : `${Math.round(km)} km`)

/** Ville affichable à partir d'une adresse « 12 rue X 95100 Argenteuil » */
export function cityOf(address: string): string {
  const m = address.match(/\b\d{5}\s+(.+)$/)
  return (m?.[1] ?? address).trim()
}

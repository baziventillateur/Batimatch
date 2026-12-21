// Nom court et initiales d'une personne. Un invité sans profil n'a que son e-mail
// (le serveur le renvoie parfois comme « nom ») : on n'affiche jamais l'adresse entière.

export interface Person {
  id?: string
  name?: string | null
  email?: string | null
}

const realName = (p: Person) => {
  const n = (p.name ?? '').trim()
  return n.includes('@') ? '' : n
}
const address = (p: Person) => (p.email || (p.name ?? '')).trim().toLowerCase()
const cap = (w: string) => w.replace(/(^|-)(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase())
/** Les morceaux lisibles de « p.chicois+bat@… » : p, chicois */
const parts = (p: Person) =>
  (address(p).split('@')[0] ?? '')
    .replace(/\+.*$/, '')
    .split(/[._]+/)
    .filter((w) => /[\p{L}\d]/u.test(w))

/** « Paul Martin » ; d'après l'e-mail : « sophie.bernard » → Sophie Bernard, « p.chicois » → P. Chicois, « contact@ideum.fr » → Contact · ideum */
export function personName(p: Person): string {
  const n = realName(p)
  if (n) return n
  const ws = parts(p)
  if (!ws.length) return '?'
  if (ws.length === 1) {
    const dom = (address(p).split('@')[1] ?? '').split('.')[0]
    return dom ? `${cap(ws[0])} · ${dom}` : cap(ws[0])
  }
  return ws.map((w) => (w.length === 1 ? `${w.toUpperCase()}.` : cap(w))).join(' ')
}

/** Encore plus court, pour une puce : « Sophie B. », « P. Chicois », « Contact » */
export function shortName(p: Person): string {
  const n = personName(p)
  if (n.includes(' · ')) return n.split(' · ')[0]
  const ws = n.split(' ')
  if (ws.length < 2 || /^\p{L}\.$/u.test(ws[0])) return n
  return `${ws[0]} ${ws[ws.length - 1][0]}.`
}

/** « Paul Martin » → PM ; « p.chicois@ideum.fr » → PC ; « contact@… » → CO */
export function initials(p: Person): string {
  const n = realName(p)
  const ws = n ? n.split(/[\s]+/).filter((w) => /[\p{L}\d]/u.test(w)) : parts(p).flatMap((w) => w.split('-'))
  if (!ws.length) return '?'
  const pick = (w: string) => (w.match(/[\p{L}\d]/u)?.[0] ?? '').toUpperCase()
  if (ws.length === 1) return ws[0].replace(/[^\p{L}\d]/gu, '').slice(0, 2).toUpperCase() || '?'
  return pick(ws[0]) + pick(ws[ws.length - 1])
}

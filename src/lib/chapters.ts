import type { ChapterLevel, DpgfItem } from './types'

/** Niveau d'un chapitre (1 par défaut) ; null pour une ligne */
export const levelOf = (it: DpgfItem): ChapterLevel | null => (it.kind === 'chapter' ? (it.level ?? 1) : null)

/**
 * Retire les chapitres qui ne contiennent plus aucune ligne après filtrage.
 * Un chapitre est gardé s'il y a une ligne avant le prochain chapitre de même niveau ou de niveau supérieur
 * (ses sous-chapitres comptent donc pour lui).
 */
export function pruneChapters<T>(rows: T[], level: (r: T) => ChapterLevel | null): T[] {
  return rows.filter((r, i) => {
    const l = level(r)
    if (l == null) return true
    for (let j = i + 1; j < rows.length; j++) {
      const lj = level(rows[j])
      if (lj == null) return true
      if (lj <= l) return false
    }
    return false
  })
}

const isPseChapter = (it: DpgfItem) => /^pse/i.test(it.ref) || /prestations? suppl/i.test(it.label)

/** Renumérote : chapitres 1 / 1.1 / 1.1.1 selon leur niveau, lignes à la suite de leur chapitre, PSE 1, PSE 2 */
export function renumber(items: DpgfItem[]): DpgfItem[] {
  const counters = [0, 0, 0]
  let chapterRef = ''
  let line = 0
  let pse = 0
  return items.map((it) => {
    if (it.kind === 'chapter') {
      if (isPseChapter(it)) return it
      const l = it.level ?? 1
      counters[l - 1]++
      for (let k = l; k < 3; k++) counters[k] = 0
      chapterRef = counters
        .slice(0, l)
        .filter((n, k) => n > 0 || k === l - 1)
        .join('.')
      line = 0
      return { ...it, ref: chapterRef }
    }
    if (it.scope === 'option') {
      pse++
      return { ...it, ref: `PSE ${pse}` }
    }
    line++
    return { ...it, ref: chapterRef ? `${chapterRef}.${line}` : String(line) }
  })
}

/** Niveau déduit d'une numérotation « 2 », « 2.1 », « 2.1.3 » (import d'un fichier) */
export function levelFromRef(ref: string): ChapterLevel {
  if (!/^\d+(\.\d+)*\.?$/.test(ref.trim())) return 1
  const n = ref.trim().replace(/\.$/, '').split('.').length
  return Math.min(3, n) as ChapterLevel
}

/** Niveau proposé pour un nouveau chapitre inséré après la position donnée : celui du chapitre précédent */
export function levelBefore(items: DpgfItem[], index: number): ChapterLevel {
  for (let i = Math.min(index, items.length - 1); i >= 0; i--) if (items[i].kind === 'chapter') return items[i].level ?? 1
  return 1
}

/** Style d'un titre de chapitre selon son niveau */
export const CHAPTER_STYLE: Record<ChapterLevel, { row: string; title: string; indent: string }> = {
  1: { row: 'bg-paper', title: 'font-title text-[1.125rem] font-bold', indent: '' },
  2: { row: 'bg-paper/50', title: 'font-title text-[1rem] font-semibold', indent: 'pl-3' },
  3: { row: '', title: 'text-[0.9375rem] font-medium text-ink-2', indent: 'pl-6' },
}

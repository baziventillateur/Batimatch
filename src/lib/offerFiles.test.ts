import { describe, expect, it } from 'vitest'
import { filesOf, filesPatch, offerMime, refusal, trustedPath } from './offerFiles'
import type { Offer, OfferFile } from './types'

const f = (kind: 'devis' | 'notice', path: string): OfferFile => ({ kind, path, name: path, size: 5, at: '' })
describe('fichiers d’une offre', () => {
  it('reprend l’ancienne notice unique, en devis si elle vient d’un e-mail', () => {
    const techNote = { path: 'l/manual/o.pdf', name: 'a.pdf', size: 1, at: '' }
    expect(filesOf({ techNote, message: '' })[0].kind).toBe('notice')
    expect(filesOf({ techNote, message: 'Offre reçue par e-mail (« x »)' })[0].kind).toBe('devis')
    expect(filesOf({ techNote, message: '', files: [f('devis', 'l/manual/o.pdf')] })).toHaveLength(1)
  })
  it('garde la première notice PDF pour l’e-mail de copie', () => {
    expect(filesPatch([f('devis', 'd.pdf'), f('notice', 'n.png'), f('notice', 'n.pdf')]).techNote?.path).toBe('n.pdf')
    expect(filesPatch([f('devis', 'd.pdf')]).techNote).toBeNull()
  })
  it('refuse les formats inconnus, vides ou trop lourds', () => {
    expect(offerMime('Plan.PDF')).toBe('application/pdf')
    expect(refusal({ name: 'x.exe', size: 5 })).toMatch(/format refusé/)
    expect(refusal({ name: 'x.pdf', size: 30 * 1024 * 1024 })).toMatch(/25 Mo/)
    expect(refusal({ name: 'x.pdf', size: 5 })).toBeNull()
  })
  it('ne suit pas un chemin vers le dossier d’une autre entreprise', () => {
    const a = { id: 'a', companyId: 'ca', company: 'Alpha' } as Offer
    const b = { id: 'b', companyId: 'cb', company: 'Beta' } as Offer
    const c = { id: 'l', offers: [a, b] }
    expect(trustedPath(c, a, 'l/ca/x.pdf')).toBe(true)
    expect(trustedPath(c, a, 'l/cb/x.pdf')).toBe(false)
    expect(trustedPath(c, a, 'z/ca/x.pdf')).toBe(false)
  })
})

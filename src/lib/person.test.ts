import { describe, expect, it } from 'vitest'
import { initials, personName, shortName } from './person'

describe('initiales et nom court', () => {
  it('prend le prénom et le nom', () => {
    expect(initials({ name: 'Paul Martin' })).toBe('PM')
    expect(initials({ name: 'Jean-Pierre de la Fontaine' })).toBe('JF')
    expect(initials({ name: 'Émir' })).toBe('ÉM')
    expect(shortName({ name: 'Sophie Bernard' })).toBe('Sophie B.')
  })
  it('se rabat sur l’e-mail, même renvoyé comme nom', () => {
    expect(initials({ name: '', email: 'p.chicois@ideum.fr' })).toBe('PC')
    expect(initials({ name: 'p.chicois@ideum.fr', email: 'p.chicois@ideum.fr' })).toBe('PC')
    expect(initials({ email: 'contact@ideum.fr' })).toBe('CO')
    expect(initials({ email: 'jean-pierre.dupont@x.fr' })).toBe('JD')
    expect(personName({ name: 'p.chicois@ideum.fr', email: 'p.chicois@ideum.fr' })).toBe('P. Chicois')
    expect(personName({ email: 'sophie.bernard@x.fr' })).toBe('Sophie Bernard')
    expect(personName({ email: 'jean-pierre.dupont+bat@x.fr' })).toBe('Jean-Pierre Dupont')
    expect(personName({ email: 'contact@ideum.fr' })).toBe('Contact · ideum')
    expect(shortName({ email: 'p.chicois@ideum.fr' })).toBe('P. Chicois')
    expect(shortName({ email: 'contact@ideum.fr' })).toBe('Contact')
    expect(personName({ name: 'Sophie Bernard', email: 's@x.fr' })).toBe('Sophie Bernard')
    expect(initials({})).toBe('?')
  })
})

// Réglages des FQR d'un projet : codification GED (morceaux du code, séparateur, chiffres du n°) et modèles de fiche
// (blocs à ajouter, renommer, déplacer, retirer ; logo et titre). Le modèle de base sert de départ ; il ne se modifie pas.
import { useEffect, useState } from 'react'
import { Copy, ImagePlus, Plus, Trash2 } from 'lucide-react'
import { api, errorMessage } from '../../data'
import type { FqrProjectInfo } from '../../data/backend'
import {
  BASE_TEMPLATE,
  BLOCK_TYPES,
  FQR_PARTIES,
  fqrRef,
  newBlockId,
  normalizeFqrCodes,
  normalizeTemplate,
  partyLabel,
  type FqrBlock,
  type FqrBlockType,
  type FqrCodes,
  type FqrTemplate,
} from '../../lib/fqr'
import { Button, Menu, MenuItem, Spinner, cx } from '../../components/ui'
import { InfoTip } from '../cprd/IndiceDialog'
import { SortableList, shrinkImage, useFileUrl } from './parts'

export default function FqrSettings({ info, templates, onChange }: { info: FqrProjectInfo; templates: FqrTemplate[]; onChange: () => void }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:items-start">
      <CodesCard info={info} onSaved={onChange} />
      <TemplatesCard templates={templates} onChange={onChange} />
    </div>
  )
}

// ─── Codification GED ───────────────────────────────────────────────────────────
function CodesCard({ info, onSaved }: { info: FqrProjectInfo; onSaved: () => void }) {
  const [codes, setCodes] = useState<FqrCodes>(info.codes)
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => setCodes(info.codes), [info.codes])
  const dirty = JSON.stringify(normalizeFqrCodes(codes)) !== JSON.stringify(info.codes)
  const set = (key: string, patch: Partial<FqrCodes['segments'][number]>) => setCodes({ ...codes, segments: codes.segments.map((s) => (s.key === key ? { ...s, ...patch } : s)) })
  const [optText, setOptText] = useState<Record<string, string>>({})
  const save = async () => {
    setState('saving')
    setError(null)
    try {
      await api.setFqrCodes(info.id, normalizeFqrCodes(codes))
      setState('saved')
      onSaved()
    } catch (e) {
      setError(errorMessage(e))
      setState('idle')
    }
  }
  const addable = !codes.segments.some((s) => s.key === 'indice')
  return (
    <section className="grid min-w-0 grid-cols-1 gap-2.5 rounded-lg border border-line-2 bg-sheet p-3 sm:p-4">
      <div className="flex items-start gap-1">
        <h2 className="font-title text-[1.125rem] font-bold">🏷️ Codification GED</h2>
        <InfoTip>
          Le code de chaque FQR, repris dans son cartouche et comme nom du PDF. Un morceau laissé vide est sauté dans le code. « Par FQR » : la valeur (localisation, bâtiment…) se choisit sur chaque
          FQR, dans la liste donnée ici.
        </InfoTip>
      </div>
      <p className="rounded-md bg-paper px-2.5 py-1.5 text-[0.8125rem]">
        Exemple : <b className="tracking-[0.02em]">{fqrRef(normalizeFqrCodes(codes), 1, '1')}</b>
      </p>
      <SortableList items={codes.segments} idOf={(s) => s.key} onMove={(segments) => setCodes({ ...codes, segments })}>
        {(s, handle) => (
          <div className="flex items-center gap-1.5 py-1 pr-1.5">
            {handle}
            <input className="field w-24 shrink-0 py-1 text-[0.8125rem] sm:w-28" value={s.label} maxLength={24} aria-label="Nom du morceau" onChange={(e) => set(s.key, { label: e.target.value })} />
            {s.key === 'num' ? (
              <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-ink-3">n° de la FQR ({'0'.repeat(codes.digits - 1)}1)</span>
            ) : s.key === 'indice' ? (
              <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-ink-3">indice de la FQR (1, 2…)</span>
            ) : s.each ? (
              <input
                className="field min-w-0 flex-1 py-1 text-[0.8125rem] font-semibold uppercase placeholder:font-normal placeholder:normal-case"
                value={optText[s.key] ?? (s.options ?? []).join(', ')}
                placeholder="liste : ZZ, B1, B2"
                aria-label={`Valeurs proposées pour ${s.label}`}
                onChange={(e) => {
                  setOptText({ ...optText, [s.key]: e.target.value })
                  set(s.key, {
                    options: e.target.value
                      .split(/[,;\s]+/)
                      .map((x) => x.trim().toUpperCase())
                      .filter(Boolean),
                  })
                }}
              />
            ) : (
              <input
                className="field min-w-0 flex-1 py-1 text-[0.8125rem] font-semibold uppercase placeholder:font-normal placeholder:normal-case"
                value={s.value ?? ''}
                maxLength={12}
                placeholder={s.key === 'emet' ? 'ex. EIF' : 'ex. ZZ'}
                aria-label={`Valeur ${s.label}`}
                onChange={(e) => set(s.key, { value: e.target.value.toUpperCase() })}
              />
            )}
            {s.key !== 'num' && s.key !== 'indice' && (
              <select
                className="field w-auto shrink-0 py-1 text-[0.75rem]"
                value={s.each ? 'each' : 'fixed'}
                aria-label={`Mode ${s.label}`}
                onChange={(e) => set(s.key, e.target.value === 'each' ? { each: true, options: s.options ?? [] } : { each: undefined, options: undefined })}
              >
                <option value="fixed">fixe</option>
                <option value="each">par FQR</option>
              </select>
            )}
            {s.key !== 'num' && (
              <button
                type="button"
                className="grid size-7 place-items-center rounded text-ink-3 hover:text-bad"
                aria-label={`Retirer ${s.label}`}
                onClick={() => setCodes({ ...codes, segments: codes.segments.filter((x) => x.key !== s.key) })}
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>
        )}
      </SortableList>
      <div className="flex flex-wrap items-center gap-2 text-[0.8125rem]">
        {codes.segments.length < 12 && (
          <button
            type="button"
            className="font-semibold text-plan hover:underline"
            onClick={() => {
              let i = 1
              while (codes.segments.some((s) => s.key === `c${i}`)) i++
              setCodes({
                ...codes,
                segments: [
                  ...codes.segments.filter((s) => s.key !== 'num' && s.key !== 'indice'),
                  { key: `c${i}`, label: 'Champ', value: '' },
                  ...codes.segments.filter((s) => s.key === 'num' || s.key === 'indice'),
                ],
              })
            }}
          >
            ＋ Morceau
          </button>
        )}
        {addable && (
          <button type="button" className="font-semibold text-plan hover:underline" onClick={() => setCodes({ ...codes, segments: [...codes.segments, { key: 'indice', label: 'Indice' }] })}>
            ＋ Indice
          </button>
        )}
        <label className="ml-auto inline-flex items-center gap-1 whitespace-nowrap text-ink-2">
          Séparateur
          <select className="field py-0.5" value={codes.sep} onChange={(e) => setCodes({ ...codes, sep: e.target.value as FqrCodes['sep'] })}>
            <option value="-">-</option>
            <option value="_">_</option>
            <option value=".">.</option>
          </select>
        </label>
        <label className="inline-flex items-center gap-1 whitespace-nowrap text-ink-2">
          Chiffres du n°
          <select className="field py-0.5" value={codes.digits} onChange={(e) => setCodes({ ...codes, digits: Number(e.target.value) })}>
            {[2, 3, 4, 5].map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <p className="text-[0.8125rem] text-bad">{error}</p>}
      {info.admin ? (
        <div className="flex items-center justify-end gap-2">
          {state === 'saved' && !dirty && <span className="text-[0.75rem] text-good">✓ Enregistré</span>}
          <Button size="sm" variant="primary" disabled={!dirty || state === 'saving'} onClick={() => void save()}>
            {state === 'saving' && <Spinner />} Enregistrer la codification
          </Button>
        </div>
      ) : (
        <p className="text-[0.75rem] text-ink-3">Seul un administrateur du projet modifie la codification.</p>
      )}
    </section>
  )
}

// ─── Modèles de fiche ───────────────────────────────────────────────────────────
function TemplatesCard({ templates, onChange }: { templates: FqrTemplate[]; onChange: () => void }) {
  const [editing, setEditing] = useState<FqrTemplate | null>(null)
  const [error, setError] = useState<string | null>(null)
  const duplicate = async (t: FqrTemplate) => {
    setError(null)
    try {
      const saved = await api.saveFqrTemplate({ ...normalizeTemplate(t), id: 'new', name: t.id === 'base' ? 'Mon modèle' : `${t.name} (copie)` })
      onChange()
      setEditing(saved)
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  if (editing) return <TemplateEditor template={editing} onClose={() => setEditing(null)} onSaved={onChange} />
  return (
    <section className="grid min-w-0 grid-cols-1 gap-2.5 rounded-lg border border-line-2 bg-sheet p-3 sm:p-4">
      <div className="flex items-start gap-1">
        <h2 className="font-title text-[1.125rem] font-bold">🧩 Modèles de FQR</h2>
        <InfoTip>Une nouvelle FQR part d’un modèle : ses rubriques, ses blocs de réponse, son logo. Une FQR garde le modèle avec lequel elle a été faite.</InfoTip>
      </div>
      <ul className="grid grid-cols-1 gap-1.5">
        {[BASE_TEMPLATE, ...templates].map((t) => (
          <li key={t.id} className="flex min-w-0 items-center gap-2 rounded-md border border-line-2 px-2.5 py-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.875rem] font-semibold">{t.name}</span>
              <span className="block truncate text-[0.75rem] text-ink-3">
                {t.blocks.length} blocs · réponses : {[...new Set(t.blocks.filter((b) => b.type === 'answer').map((b) => partyLabel(b.party)))].join(', ') || 'aucune'}
              </span>
            </span>
            {t.id === 'base' ? (
              <Button size="sm" icon={<Copy size={13} />} onClick={() => void duplicate(t)}>
                Personnaliser
              </Button>
            ) : (
              <>
                <Button size="sm" onClick={() => setEditing(t)}>
                  Modifier
                </Button>
                <Menu label={`Actions ${t.name}`} icon={<span className="text-[1rem] leading-none">⋯</span>}>
                  {(close) => (
                    <>
                      <MenuItem icon={<Copy size={14} />} onClick={() => (close(), void duplicate(t))}>
                        Dupliquer
                      </MenuItem>
                      <MenuItem
                        icon={<Trash2 size={14} />}
                        danger
                        onClick={() => {
                          close()
                          void api.deleteFqrTemplate(t.id).then(onChange, (e) => setError(errorMessage(e)))
                        }}
                      >
                        Supprimer le modèle
                      </MenuItem>
                    </>
                  )}
                </Menu>
              </>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="text-[0.8125rem] text-bad">{error}</p>}
    </section>
  )
}

function TemplateEditor({ template, onClose, onSaved }: { template: FqrTemplate; onClose: () => void; onSaved: () => void }) {
  const [t, setT] = useState<FqrTemplate>(template)
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const logo = useFileUrl(t.logo || undefined)
  const setBlock = (id: string, patch: Partial<FqrBlock>) => setT({ ...t, blocks: t.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)) })
  const add = (type: FqrBlockType) => {
    const id = newBlockId(t, type)
    setT({ ...t, blocks: [...t.blocks, { id, type, label: type === 'answer' ? 'Réponse du bureau de contrôle' : BLOCK_TYPES[type].name, ...(type === 'answer' ? { party: 'BC' } : {}) }] })
    setOpen(id)
  }
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      setT(await api.saveFqrTemplate(t))
      onSaved()
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const uploadLogo = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    try {
      setT({ ...t, logo: await api.uploadFqrLogo(await shrinkImage(file)) })
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3 rounded-lg border border-plan/40 bg-sheet p-3 sm:p-4">
      <div className="flex items-center gap-2">
        <h2 className="font-title text-[1.125rem] font-bold">✏️ Modèle</h2>
        <span className="ml-auto text-[0.75rem] text-ink-3">Les FQR déjà créées gardent leur modèle.</span>
      </div>
      <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="grid gap-1 text-[0.8125rem] font-medium text-ink-2">
          Nom du modèle
          <input className="field py-1.5" value={t.name} maxLength={60} onChange={(e) => setT({ ...t, name: e.target.value })} />
        </label>
        <label className="grid gap-1 text-[0.8125rem] font-medium text-ink-2">
          Titre de la fiche
          <input className="field py-1.5" value={t.title} maxLength={80} onChange={(e) => setT({ ...t, title: e.target.value })} />
        </label>
        <label className="flex h-10 cursor-pointer items-center gap-2 rounded-md border border-dashed border-line px-2 text-[0.8125rem] text-ink-2 hover:border-plan">
          {logo ? <img src={logo} alt="Logo" className="h-7 max-w-24 object-contain" /> : <ImagePlus size={15} />}
          {logo ? 'Changer' : 'Logo'}
          <input type="file" accept="image/*" hidden onChange={(e) => void uploadLogo(e.target.files?.[0])} />
        </label>
      </div>
      <p className="text-[0.75rem] text-ink-3">Glissez les blocs pour les ranger dans l’ordre de la fiche. L’en-tête (logo, n°, affaire) et le cartouche GED sont toujours présents.</p>
      <SortableList items={t.blocks} idOf={(b) => b.id} onMove={(blocks) => setT({ ...t, blocks })}>
        {(b, handle) => (
          <div className="grid">
            <div className="flex items-center gap-1.5 py-1 pr-1.5">
              {handle}
              <span className="w-5 text-center" aria-hidden>
                {BLOCK_TYPES[b.type].icon}
              </span>
              <input
                className={cx('field min-w-0 flex-1 py-1 text-[0.8438rem]', b.type === 'heading' && 'font-bold uppercase')}
                value={b.label}
                maxLength={80}
                aria-label="Nom du bloc"
                onChange={(e) => setBlock(b.id, { label: e.target.value })}
              />
              {b.type === 'answer' && (
                <button
                  type="button"
                  className="shrink-0 rounded-full bg-plan-soft px-2 py-0.5 text-[0.75rem] font-semibold text-plan"
                  onClick={() => setOpen(open === b.id ? null : b.id)}
                  title="Qui répond"
                >
                  {b.party}
                </button>
              )}
              <button
                type="button"
                className="grid size-7 shrink-0 place-items-center rounded text-ink-3 hover:text-bad"
                aria-label={`Retirer ${b.label}`}
                onClick={() => setT({ ...t, blocks: t.blocks.filter((x) => x.id !== b.id) })}
              >
                <Trash2 size={13} />
              </button>
            </div>
            {b.type === 'answer' && open === b.id && (
              <div className="grid gap-1.5 border-t border-line-2 px-2.5 py-2 text-[0.8125rem] sm:grid-cols-2">
                <label className="grid gap-1 text-ink-2">
                  Répond : les destinataires du rôle
                  <select className="field py-1" value={b.party} onChange={(e) => setBlock(b.id, { party: e.target.value })}>
                    {FQR_PARTIES.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1 text-ink-2">
                  Question oui / non (facultatif)
                  <input
                    className="field py-1"
                    value={b.ask ?? ''}
                    maxLength={120}
                    placeholder="Avis du représentant du client à solliciter"
                    onChange={(e) => setBlock(b.id, { ask: e.target.value || undefined })}
                  />
                  <span className="text-[0.6875rem] text-ink-3">Réponse « non » : les réponses suivantes deviennent sans objet. « oui » : leurs destinataires sont prévenus.</span>
                </label>
              </div>
            )}
          </div>
        )}
      </SortableList>
      <div className="flex flex-wrap items-center gap-2">
        <Menu
          label="Ajouter un bloc"
          wide
          align="left"
          icon={
            <span className="inline-flex items-center gap-1 px-1.5 text-[0.8125rem] font-semibold text-plan">
              <Plus size={14} /> Ajouter un bloc
            </span>
          }
        >
          {(close) => (
            <>
              {(Object.keys(BLOCK_TYPES) as FqrBlockType[]).map((type) => (
                <MenuItem key={type} onClick={() => (close(), add(type))}>
                  <span className="grid">
                    <span>
                      {BLOCK_TYPES[type].icon} {BLOCK_TYPES[type].name}
                    </span>
                    <span className="text-[0.75rem] text-ink-3">{BLOCK_TYPES[type].hint}</span>
                  </span>
                </MenuItem>
              ))}
            </>
          )}
        </Menu>
        {error && <p className="text-[0.8125rem] text-bad">{error}</p>}
        <span className="ml-auto flex gap-2">
          <Button size="sm" variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button size="sm" variant="primary" disabled={busy || !t.blocks.length} onClick={() => void save()}>
            {busy && <Spinner />} Enregistrer le modèle
          </Button>
        </span>
      </div>
    </section>
  )
}

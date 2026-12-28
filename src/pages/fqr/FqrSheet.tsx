// Une FQR : la fiche telle qu'elle sera diffusée (en-tête, question, réponses, cartouche GED).
// L'équipe du projet la rédige en brouillon (enregistrement automatique), l'envoie, relance, clôture ou crée un nouvel indice ;
// chaque destinataire répond dans le bloc de son rôle (texte, images, pièces jointes, oui / non). « PDF » imprime la fiche, nommée par son code.
// Sur téléphone, les actions passent dans une barre en bas de l'écran, l'action attendue à droite.
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Check, CheckCheck, FileDown, History, Lock, LockOpen, Mail, MoreHorizontal, PenLine, RotateCcw, Send, Trash2, Users } from 'lucide-react'
import { api, errorMessage } from '../../data'
import { useAuth } from '../../data/auth'
import { todayIso, fmtFr } from '../../lib/cprd'
import {
  COPY_PARTY,
  DEFAULT_FQR_CODES,
  FQR_PARTIES,
  answerParties,
  answerSkipped,
  expectedAnswers,
  fqrRef,
  fqrSegments,
  fqrSubject,
  isAnswered,
  missingSegments,
  myFqrState,
  nextFqrIndice,
  partyLabel,
  pendingParties,
  recipientLabel,
  recipientsText,
  segValueKey,
  type FqrBlock,
  type FqrCodes,
  type FqrItem,
  type FqrRecipient,
  type FqrValue,
} from '../../lib/fqr'
import { useProjectContext } from '../../lib/projectContext'
import { Button, Dialog, EmptyState, Loading, Menu, MenuItem, Spinner, cx } from '../../components/ui'
import { FileList, FqrImage, FqrStatePill, ImageGallery, useFileUrl, useNarrow } from './parts'

type Patch = Partial<Pick<FqrItem, 'values' | 'subject' | 'recipients' | 'copies' | 'due_date' | 'ref'>>
type DialogKind = 'recipients' | 'send' | 'remind' | 'indice' | 'delete' | 'close' | null

const initials = (name: string) =>
  name
    .replace(/\(.*\)/, '')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0]?.toUpperCase())
    .join('')
    .slice(0, 3)

export default function FqrSheet() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const { profile } = useAuth()
  const today = todayIso()
  const narrow = useNarrow()
  const [f, setF] = useState<FqrItem | null>(null)
  const [codes, setCodes] = useState<FqrCodes>(DEFAULT_FQR_CODES)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [dialog, setDialog] = useState<DialogKind>(null)
  const fRef = useRef<FqrItem | null>(null)
  fRef.current = f

  const load = useCallback(
    () =>
      api.listFqr(undefined, id).then(
        ([x]) => (x ? setF(x) : setError('Cette FQR n’existe plus, ou elle ne vous est pas adressée.')),
        (e) => setError(errorMessage(e)),
      ),
    [id],
  )
  useEffect(() => {
    setF(null)
    setError(null)
    void load()
  }, [load])

  // Le sélecteur d'outils reste dans ce projet
  const setCtx = useProjectContext((x) => x.set)
  const manager = f?.role === 'manager'
  useEffect(() => {
    if (f && manager) setCtx({ pid: f.project_id, name: f.project_name ?? '', fid: f.id, consult: true, cprd: true })
  }, [f?.project_id, f?.project_name, f?.id, manager, setCtx]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!f || !manager) return
    api.fqrProjects().then(
      (ps) => setCodes(ps.find((p) => p.id === f.project_id)?.codes ?? DEFAULT_FQR_CODES),
      () => {},
    )
  }, [f?.project_id, manager]) // eslint-disable-line react-hooks/exhaustive-deps

  // ─── Enregistrement automatique (brouillon ; ensuite date de retour, destinataires, copies) ───
  const pending = useRef<Patch>({})
  const timer = useRef<number | undefined>(undefined)
  const saving = useRef(false)
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current)
    if (saving.current || !fRef.current || !Object.keys(pending.current).length) return
    saving.current = true
    const patch = pending.current
    pending.current = {}
    setSaveState('saving')
    try {
      const v = await api.saveFqr(fRef.current.id, patch, fRef.current.version)
      setF((cur) => cur && { ...cur, version: v })
      setSaveState('saved')
    } catch (e) {
      pending.current = { ...patch, ...pending.current }
      setSaveState('error')
      setNotice(errorMessage(e))
    } finally {
      saving.current = false
      if (Object.keys(pending.current).length) timer.current = window.setTimeout(() => void flush(), 700)
    }
  }, [])
  const edit = useCallback(
    (patch: Patch) => {
      setF((cur) => cur && { ...cur, ...patch })
      pending.current = { ...pending.current, ...patch }
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => void flush(), 700)
    },
    [flush],
  )
  useEffect(() => () => void flush(), [flush])

  // Code GED du brouillon : suit la codification du projet (et les morceaux choisis sur cette FQR)
  const segPick = JSON.stringify(codes.segments.filter((x) => x.each).map((x) => f?.values[segValueKey(x.key)]?.text ?? ''))
  useEffect(() => {
    if (!f || !manager || f.status !== 'draft' || f.replaced_by) return
    const ref = fqrRef(codes, f.number, f.indice, f.values)
    if (ref !== f.ref) edit({ ref })
  }, [codes, f?.number, f?.indice, f?.status, manager, segPick]) // eslint-disable-line react-hooks/exhaustive-deps

  // Impression (PDF) : le fichier prend le code de la FQR pour nom
  useEffect(() => {
    if (!f) return
    const before = () => {
      document.title = f.ref || `FQR ${String(f.number).padStart(2, '0')}`
    }
    const after = () => {
      document.title = 'Batimatch'
    }
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => {
      window.removeEventListener('beforeprint', before)
      window.removeEventListener('afterprint', after)
    }
  }, [f?.ref, f?.number]) // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !f)
    return (
      <EmptyState title="FQR introuvable" action={<Button onClick={() => nav('/fqr')}>Voir mes FQR</Button>}>
        {error}
      </EmptyState>
    )
  if (!f) return <Loading label="Ouverture de la FQR" />

  const old = !!f.replaced_by
  const draft = f.status === 'draft' && !old
  const canWrite = manager && draft
  const canFollow = manager && !old && f.status !== 'closed'
  const setValue = (block: string, v: FqrValue) => {
    const values = { ...f.values, [block]: v }
    edit({ values, subject: fqrSubject({ template: f.template, values }) })
  }
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setNotice(null)
    try {
      await flush()
      await fn()
      if (done) setNotice(done)
      await load()
    } catch (e) {
      setNotice(errorMessage(e))
    }
  }
  const waiting = pendingParties(f)
  const parties = answerParties(f.template)
  const answerers = f.recipients.filter((r) => r.party !== COPY_PARTY)
  const noAnswerer = parties.filter((p) => !f.recipients.some((r) => r.party === p))
  const codeGaps = canWrite ? missingSegments(codes, f.values) : []
  const authorName = f.created_by_name || [profile?.firstName, profile?.lastName].filter(Boolean).join(' ')

  // Destinataire : où en est sa réponse, et le chemin jusqu'à son bloc
  const mine = manager ? 'none' : myFqrState(f, today)
  const myBlocks = f.template.blocks.filter((b) => b.type === 'answer' && f.my_parties?.includes(b.party ?? ''))
  const myTodo = expectedAnswers(f).find((b) => f.my_parties?.includes(b.party ?? '') && !isAnswered(f.values[b.id]))
  const myDone = myBlocks.map((b) => f.values[b.id]).filter((v) => isAnswered(v))
  const goAnswer = () => {
    if (!myTodo) return
    document.getElementById(`blk-${myTodo.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    window.setTimeout(() => (document.getElementById(`ans-${myTodo.id}`) as HTMLTextAreaElement | null)?.focus({ preventScroll: true }), 450)
  }

  // ─── Action attendue (à droite ; en bas de l'écran sur téléphone) ───
  let main: ReactNode = null
  if (canWrite)
    main = (
      <Button size="sm" variant="primary" icon={<Send size={14} />} onClick={() => setDialog(answerers.length ? 'send' : 'recipients')}>
        Envoyer
      </Button>
    )
  else if (canFollow && f.status === 'answered')
    main = (
      <Button size="sm" variant="primary" icon={<Lock size={14} />} onClick={() => setDialog('close')}>
        Clôturer
      </Button>
    )
  else if (canFollow && f.status === 'sent' && waiting.length > 0)
    main = (
      <Button size="sm" variant="primary" icon={<Mail size={14} />} onClick={() => setDialog('remind')}>
        Relancer
      </Button>
    )
  else if (!manager && myTodo && f.status !== 'closed' && !old)
    main = (
      <Button size="sm" variant="primary" icon={<PenLine size={14} />} onClick={goAnswer}>
        Répondre
      </Button>
    )
  const menuItems = manager && !old
  return (
    <div className="mx-auto flex max-w-[900px] flex-col gap-3 pb-16 sm:pb-0">
      {/* Retour au projet, état de l'enregistrement */}
      <div className="no-print flex flex-wrap items-center gap-2">
        <Link to={manager ? `/fqr/p/${f.project_id}` : '/fqr'} className="inline-flex min-w-0 items-center gap-1 text-[0.875rem] text-ink-2 hover:text-ink">
          <ArrowLeft size={15} /> <span className="truncate">{f.project_name}</span>
        </Link>
        <span className="ml-auto flex items-center gap-1.5 text-[0.75rem] text-ink-3" aria-live="polite">
          {saveState === 'saving' ? (
            <>
              <Spinner /> Enregistrement
            </>
          ) : saveState === 'saved' ? (
            <>
              <Check size={13} /> Enregistré
            </>
          ) : saveState === 'error' ? (
            <span className="text-bad">Non enregistré</span>
          ) : null}
        </span>
      </div>
      <div className="no-print flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <h1 className="font-title text-[1.25rem] leading-none font-bold sm:text-[1.75rem]">FQR N°{String(f.number).padStart(2, '0')}</h1>
        <span className="text-[0.8125rem] text-ink-3">ind. {f.indice}</span>
        <FqrStatePill f={f} today={today} />
        {/* Barre d'actions : en ligne sur grand écran, en bas sur téléphone */}
        <div className="fqr-actions fixed inset-x-0 bottom-0 z-30 flex items-center gap-1.5 border-t border-line bg-sheet/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur sm:static sm:z-auto sm:ml-auto sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
          {manager && !old && f.status !== 'closed' && (
            <Button size="sm" icon={<Users size={14} />} onClick={() => setDialog('recipients')} aria-label={`Destinataires (${f.recipients.length})`} title="Destinataires et copies">
              <span className="hidden sm:inline">Destinataires</span>
              {f.recipients.length > 0 && <b className="num">{f.recipients.length}</b>}
            </Button>
          )}
          <Button
            size="sm"
            icon={<FileDown size={14} />}
            onClick={() => void flush().then(() => window.print())}
            aria-label="PDF"
            title="Imprimer ou enregistrer en PDF (nom du fichier : le code de la FQR)"
          >
            <span className="hidden sm:inline">PDF</span>
          </Button>
          {canFollow && f.status === 'answered' && !narrow && (
            <Button size="sm" icon={<RotateCcw size={14} />} onClick={() => setDialog('indice')}>
              Nouvel indice
            </Button>
          )}
          {menuItems && (
            <Menu label="Autres actions" icon={<MoreHorizontal size={16} />} up={narrow}>
              {(close) => (
                <>
                  {f.status === 'sent' && (
                    <MenuItem icon={<Lock size={14} />} onClick={() => (close(), setDialog('close'))}>
                      Clôturer la FQR
                    </MenuItem>
                  )}
                  {f.status === 'closed' && (
                    <MenuItem icon={<LockOpen size={14} />} onClick={() => (close(), void act(() => api.setFqrStatus(f.id, 'open'), 'FQR rouverte.'))}>
                      Rouvrir
                    </MenuItem>
                  )}
                  {f.status !== 'draft' && (
                    <MenuItem icon={<History size={14} />} onClick={() => (close(), setDialog('indice'))}>
                      Nouvel indice ({nextFqrIndice(f.indice)})
                    </MenuItem>
                  )}
                  {draft && (
                    <MenuItem icon={<Trash2 size={14} />} danger onClick={() => (close(), setDialog('delete'))}>
                      Supprimer le brouillon
                    </MenuItem>
                  )}
                </>
              )}
            </Menu>
          )}
          {main && <span className="ml-auto sm:ml-0">{main}</span>}
        </div>
      </div>
      {notice && (
        <p className="no-print rounded-md border border-line-2 bg-sheet px-3 py-2 text-[0.8438rem] text-ink-2" role="status">
          {notice}
        </p>
      )}
      {old && (
        <p className="no-print rounded-md border border-dashed border-line bg-paper px-3 py-2 text-[0.8438rem] text-ink-2">
          Ancien indice : la FQR continue à l’indice suivant.{' '}
          <Link to={`/fqr/f/${f.replaced_by}`} className="font-semibold text-plan hover:underline">
            Ouvrir le dernier indice
          </Link>
        </p>
      )}
      {manager && draft && noAnswerer.length > 0 && answerers.length > 0 && (
        <p className="no-print rounded-md bg-warn-soft px-3 py-2 text-[0.8125rem] text-warn">
          ⚠️ Personne pour répondre en tant que {noAnswerer.map(partyLabel).join(', ')} : ajoutez un destinataire de ce rôle, ou retirez le bloc du modèle.
        </p>
      )}
      {codeGaps.length > 0 && (
        <p className="no-print rounded-md bg-warn-soft px-3 py-2 text-[0.8125rem] text-warn">
          ⚠️ Code GED incomplet : {codeGaps.map((x) => x.label).join(', ')} ·{' '}
          <button type="button" className="font-semibold underline underline-offset-2" onClick={() => document.getElementById(`seg-${codeGaps[0].key}`)?.focus()}>
            Compléter ›
          </button>
        </p>
      )}
      {!manager && !old && f.status !== 'closed' && <MyBanner f={f} mine={mine} myBlocks={myBlocks} myDone={myDone} onAnswer={myTodo ? goAnswer : undefined} />}

      {/* La fiche */}
      <article className="fqr-page rounded-lg border border-line-2 bg-sheet shadow-[var(--shadow-1)]">
        <SheetHeader f={f} />
        <div className="grid gap-0">
          {groupBlocks(f.template.blocks).map((g, i) =>
            Array.isArray(g) ? (
              <div key={`g${i}`} className={cx('fqr-answers grid gap-3 border-t border-line-2 p-3 sm:p-4', g.length > 1 && 'md:grid-cols-2')}>
                {g.map((b) => (
                  <AnswerBlock key={b.id} f={f} b={b} today={today} onDone={load} />
                ))}
              </div>
            ) : (
              <Fragment key={g.id}>
                <Block
                  f={f}
                  b={g}
                  editable={canWrite}
                  followEditable={canFollow}
                  authorName={authorName}
                  onValue={(v) => setValue(g.id, v)}
                  onDue={(d) => edit({ due_date: d })}
                  onCopies={(c) => edit({ copies: c })}
                  onRecipients={manager && !old && f.status !== 'closed' ? () => setDialog('recipients') : undefined}
                />
              </Fragment>
            ),
          )}
        </div>
        <Cartouche f={f} codes={codes} onPick={canWrite ? (key, text) => setValue(segValueKey(key), { text }) : undefined} />
      </article>

      {manager && !!f.mails?.length && <MailHistory mails={f.mails} />}

      {dialog === 'recipients' && <RecipientsDialog f={f} onClose={() => setDialog(null)} onSave={(recipients) => (edit({ recipients }), setDialog(null))} />}
      <Dialog open={dialog === 'send' || dialog === 'remind'} onClose={() => setDialog(null)} title={dialog === 'remind' ? 'Relancer les destinataires' : 'Envoyer la FQR'}>
        <SendBody
          f={f}
          remind={dialog === 'remind'}
          noAnswerer={noAnswerer}
          codeGaps={codeGaps.map((x) => x.label)}
          onCancel={() => setDialog(null)}
          onSend={(msg) => {
            setDialog(null)
            void act(
              () => api.sendFqr(f.id, msg),
              dialog === 'remind' ? '📨 Relance envoyée aux destinataires qui n’ont pas répondu.' : '📨 FQR envoyée : chaque destinataire reçoit un e-mail avec le lien pour répondre.',
            )
          }}
        />
      </Dialog>
      {dialog === 'close' && (
        <CloseDialog
          f={f}
          waiting={waiting}
          onClose={() => setDialog(null)}
          onConfirm={(notify) => {
            setDialog(null)
            void act(() => api.closeFqr(f.id, notify), notify ? '✅ FQR clôturée : la fiche finale part aux destinataires et aux copies.' : '✅ FQR clôturée.')
          }}
        />
      )}
      <Dialog open={dialog === 'indice'} onClose={() => setDialog(null)} title={`Créer l’indice ${nextFqrIndice(f.indice)}`}>
        <div className="grid gap-3 text-[0.875rem] text-ink-2">
          <p>
            La question est reprise en brouillon à l’indice {nextFqrIndice(f.indice)}, sans les réponses : modifiez-la puis renvoyez-la. L’indice {f.indice} reste consultable.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDialog(null)}>
              Annuler
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setDialog(null)
                void (async () => {
                  try {
                    await flush()
                    nav(`/fqr/f/${await api.newFqrIndice(f.id)}`)
                  } catch (e) {
                    setNotice(errorMessage(e))
                  }
                })()
              }}
            >
              Créer l’indice {nextFqrIndice(f.indice)}
            </Button>
          </div>
        </div>
      </Dialog>
      <Dialog open={dialog === 'delete'} onClose={() => setDialog(null)} title="Supprimer ce brouillon ?">
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDialog(null)}>
            Annuler
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              setDialog(null)
              window.clearTimeout(timer.current)
              pending.current = {}
              void api.deleteFqr(f.id).then(
                () => nav(`/fqr/p/${f.project_id}`),
                (e) => setNotice(errorMessage(e)),
              )
            }}
          >
            Supprimer
          </Button>
        </div>
      </Dialog>
    </div>
  )
}

/** Bandeau du destinataire : sa réponse à donner (et le chemin jusqu'à son bloc), donnée, ou rien à répondre */
function MyBanner({ f, mine, myBlocks, myDone, onAnswer }: { f: FqrItem; mine: string; myBlocks: FqrBlock[]; myDone: FqrValue[]; onAnswer?: () => void }) {
  const roles = [...new Set(myBlocks.map((b) => partyLabel(b.party)))].join(', ')
  if (mine === 'todo' || mine === 'late')
    return (
      <div className={cx('no-print flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md px-3 py-2 text-[0.8438rem]', mine === 'late' ? 'bg-bad-soft text-bad' : 'bg-plan-soft text-plan')}>
        <span>
          💬 Vous répondez pour <b>{roles}</b>
          {f.due_date && (
            <>
              {' '}
              · retour demandé le <b>{fmtFr(f.due_date)}</b>
            </>
          )}
        </span>
        {onAnswer && (
          <Button size="sm" variant="primary" icon={<PenLine size={14} />} className="ml-auto" onClick={onAnswer}>
            Répondre ↓
          </Button>
        )}
      </div>
    )
  if (mine === 'done') {
    const last = myDone
      .map((v) => v.at ?? '')
      .sort()
      .pop()
    return <p className="no-print rounded-md bg-good-soft px-3 py-2 text-[0.8438rem] text-good">✅ Réponse envoyée{last ? ` le ${fmtFr(last.slice(0, 10))}` : ''} · modifiable jusqu’à la clôture.</p>
  }
  if (myBlocks.length) return <p className="no-print rounded-md bg-paper px-3 py-2 text-[0.8438rem] text-ink-2">ℹ️ Votre avis n’est pas sollicité sur cette FQR : rien à répondre pour le moment.</p>
  if (f.my_parties?.includes(COPY_PARTY))
    return <p className="no-print rounded-md bg-paper px-3 py-2 text-[0.8438rem] text-ink-2">📨 Vous êtes en copie de cette FQR : pour information, aucune réponse n’est attendue de vous.</p>
  return null
}

function MailHistory({ mails }: { mails: NonNullable<FqrItem['mails']> }) {
  const [all, setAll] = useState(false)
  const KIND: Record<string, string> = { sent: 'Envoi', reminder: 'Relance', answered: 'Réponse reçue', closed: 'Fiche finale' }
  return (
    <details className="no-print rounded-md border border-line-2 bg-sheet px-3 py-2 text-[0.8125rem]">
      <summary className="cursor-pointer font-semibold text-ink-2">📨 E-mails envoyés ({mails.length})</summary>
      <ul className="mt-2 grid gap-1">
        {(all ? mails : mails.slice(0, 5)).map((m, i) => (
          <li key={i} className="flex flex-wrap items-center gap-x-2 text-ink-2">
            <span className="num text-ink-3">{fmtFr(m.at.slice(0, 10))}</span>
            <span>{KIND[m.kind] ?? m.kind}</span>
            <span className="truncate text-ink-3">{m.to}</span>
            {m.status === 'failed' && <span className="text-bad">échec</span>}
          </li>
        ))}
      </ul>
      {mails.length > 5 && !all && (
        <button type="button" className="mt-1 text-[0.8125rem] font-semibold text-plan hover:underline" onClick={() => setAll(true)}>
          Tout voir ({mails.length})
        </button>
      )}
    </details>
  )
}

/** Clôture : réponses figées ; la fiche finale peut partir aux destinataires et aux copies */
function CloseDialog({ f, waiting, onClose, onConfirm }: { f: FqrItem; waiting: string[]; onClose: () => void; onConfirm: (notify: boolean) => void }) {
  const [notify, setNotify] = useState(f.recipients.length > 0)
  return (
    <Dialog open onClose={onClose} title={`Clôturer la FQR N°${String(f.number).padStart(2, '0')} ?`}>
      <div className="grid gap-3 text-[0.875rem] text-ink-2">
        <p>Les réponses ne seront plus modifiables. Vous pourrez la rouvrir, ou créer un nouvel indice.</p>
        {waiting.length > 0 && <p className="rounded-md bg-warn-soft px-3 py-2 text-[0.8125rem] text-warn">⚠️ Réponse encore attendue : {waiting.map(partyLabel).join(', ')}.</p>}
        {f.recipients.length > 0 && (
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-plan)]" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            <span>Envoyer la fiche finale aux destinataires et aux copies ({new Set(f.recipients.map((r) => r.email)).size})</span>
          </label>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="primary" icon={<Lock size={14} />} onClick={() => onConfirm(notify)}>
            Clôturer
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

/** Blocs dans l'ordre ; les réponses qui se suivent sont regroupées (côte à côte sur grand écran et à l'impression) */
function groupBlocks(blocks: FqrBlock[]): (FqrBlock | FqrBlock[])[] {
  const out: (FqrBlock | FqrBlock[])[] = []
  for (const b of blocks) {
    const last = out[out.length - 1]
    if (b.type === 'answer' && Array.isArray(last)) last.push(b)
    else out.push(b.type === 'answer' ? [b] : b)
  }
  return out
}

function SheetHeader({ f }: { f: FqrItem }) {
  const logo = useFileUrl(f.template.logo || undefined)
  return (
    <header className="grid grid-cols-[auto_1fr] border-b border-line-2">
      <div className="grid w-28 place-items-center border-r border-line-2 p-2 sm:w-44">
        {logo ? (
          <img src={logo} alt="Logo" className="max-h-14 max-w-full object-contain" />
        ) : (
          <span className="text-center text-[0.9375rem] leading-tight font-bold text-ink">{f.created_by_company || ' '}</span>
        )}
      </div>
      <div className="grid min-w-0">
        <div className="grid grid-cols-[auto_1fr] border-b border-line-2">
          <span className="border-r border-line-2 px-3 py-2 text-[0.9375rem] font-bold text-bad">N°{String(f.number).padStart(2, '0')}</span>
          <span className="min-w-0 truncate px-3 py-2 text-[0.875rem] font-bold text-bad">AFFAIRE : {f.project_name}</span>
        </div>
        <p className="px-3 py-2.5 text-center text-[0.9375rem] font-bold tracking-[0.02em] uppercase">{f.template.title}</p>
      </div>
    </header>
  )
}

/** Zone de texte qui grandit avec son contenu (et s'imprime en entier) */
function AutoText({ value, onChange, placeholder, editable, rows = 2, id }: { value: string; onChange: (v: string) => void; placeholder?: string; editable: boolean; rows?: number; id: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const t = ref.current
    if (!t) return
    t.style.height = 'auto'
    t.style.height = `${t.scrollHeight + 2}px`
  }, [value])
  if (!editable) return value.trim() ? <p className="text-[0.9062rem] leading-relaxed whitespace-pre-wrap">{value}</p> : <p className="text-[0.875rem] text-ink-3 italic">—</p>
  return <textarea id={id} ref={ref} rows={rows} className="fqr-input w-full resize-none" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
}

function Row({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="fqr-row grid gap-1 border-t border-line-2 px-3 py-2.5 sm:grid-cols-[11rem_1fr] sm:gap-3 sm:px-4">
      <label htmlFor={htmlFor} className="pt-0.5 text-[0.8125rem] font-semibold text-ink-2 underline decoration-line underline-offset-2">
        {label} :
      </label>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** Pied « Date · Nom · Visa » (comme la fiche papier) */
function SignLine({ date, name, visa, small }: { date: string; name: string; visa: string; small?: boolean }) {
  return (
    <p className={cx('fqr-sign grid grid-cols-[auto_1fr_auto] gap-x-3 gap-y-0.5 border-t border-line-2 px-3 py-1.5', small ? 'text-[0.75rem] text-ink-2' : 'text-[0.8438rem] sm:px-4')}>
      <span>
        <b>Date :</b> {date}
      </span>
      <span className="min-w-0 truncate">
        <b>Nom :</b> {name}
      </span>
      <span>
        <b>Visa :</b> {visa}
      </span>
    </p>
  )
}

function Block({
  f,
  b,
  editable,
  followEditable,
  authorName,
  onValue,
  onDue,
  onCopies,
  onRecipients,
}: {
  f: FqrItem
  b: FqrBlock
  editable: boolean
  followEditable: boolean
  authorName: string
  onValue: (v: FqrValue) => void
  onDue: (d: string | null) => void
  onCopies: (c: string) => void
  onRecipients?: () => void
}) {
  const v = f.values[b.id] ?? {}
  const id = `fqr-${b.id}`
  if (b.type === 'heading') return <h2 className="fqr-heading border-t border-line-2 bg-paper px-3 py-2 text-[0.875rem] font-bold tracking-[0.02em] uppercase sm:px-4">{b.label}</h2>
  if (b.type === 'parties') {
    const [emet, dest] = b.label.split('/').map((x) => x.trim())
    const to = recipientsText(f.recipients)
    return (
      <div className="fqr-parties grid grid-cols-2 border-t border-line-2 text-center">
        <div className="border-r border-line-2">
          <p className="border-b border-line-2 bg-paper py-1 text-[0.75rem] font-bold uppercase">{emet || 'Émetteur'}</p>
          <p className="px-2 py-2 text-[0.875rem] font-semibold">{[authorName, f.created_by_company].filter(Boolean).join(' · ') || '—'}</p>
        </div>
        <div>
          <p className="border-b border-line-2 bg-paper py-1 text-[0.75rem] font-bold uppercase">{dest || 'Destinataire'}</p>
          {to ? (
            <p className="px-2 py-2 text-[0.875rem] font-semibold">{to}</p>
          ) : onRecipients ? (
            <button type="button" className="no-print px-2 py-2 text-[0.8438rem] font-semibold text-plan hover:underline" onClick={onRecipients}>
              ＋ Ajouter les destinataires
            </button>
          ) : (
            <p className="px-2 py-2 text-ink-3">—</p>
          )}
        </div>
      </div>
    )
  }
  if (b.type === 'field')
    return (
      <Row label={b.label} htmlFor={id}>
        {editable ? (
          <input id={id} className="fqr-input w-full" value={v.text ?? ''} onChange={(e) => onValue({ ...v, text: e.target.value })} />
        ) : (
          <p className="text-[0.9062rem]">{v.text?.trim() || <span className="text-ink-3 italic">—</span>}</p>
        )}
      </Row>
    )
  if (b.type === 'text')
    return (
      <Row label={b.label} htmlFor={id}>
        <AutoText id={id} value={v.text ?? ''} editable={editable} onChange={(text) => onValue({ ...v, text })} />
      </Row>
    )
  if (b.type === 'images')
    return editable || v.images?.length ? (
      <div className="border-t border-line-2 px-3 py-2.5 sm:px-4">
        <p className="mb-1.5 text-[0.8125rem] font-semibold text-ink-2">{b.label}</p>
        <ImageGallery paths={v.images ?? []} editable={editable} label={b.label} onChange={(images) => onValue({ ...v, images })} upload={(file) => api.uploadFqrImage(f.project_id, f.id, file)} />
      </div>
    ) : null
  if (b.type === 'files')
    return (
      <Row label={b.label}>
        {editable || v.files?.length ? (
          <FileList files={v.files ?? []} editable={editable} onChange={(files) => onValue({ ...v, files })} upload={(file) => api.uploadFqrFile(f.project_id, f.id, file)} />
        ) : (
          <p className="text-[0.875rem] text-ink-3 italic">—</p>
        )}
      </Row>
    )
  if (b.type === 'due')
    return (
      <Row label={b.label} htmlFor={id}>
        {followEditable ? (
          <input id={id} type="date" lang="fr" className="fqr-input w-44 font-semibold" value={f.due_date ?? ''} onChange={(e) => onDue(e.target.value || null)} />
        ) : (
          <p className="text-[0.9062rem] font-semibold">{f.due_date ? fmtFr(f.due_date) : '—'}</p>
        )}
      </Row>
    )
  if (b.type === 'sign') {
    const day = f.sent_at ? fmtFr(f.sent_at.slice(0, 10)) : ''
    return <SignLine date={day || '…'} name={authorName || '—'} visa={day ? `✓ ${initials(authorName)}` : ''} />
  }
  if (b.type === 'copies') {
    const cc = f.recipients.filter((r) => r.party === COPY_PARTY)
    return (
      <Row label={b.label} htmlFor={id}>
        <div className="grid gap-1.5">
          {cc.length > 0 && <p className="text-[0.875rem]">{cc.map(recipientLabel).join(' · ')}</p>}
          {followEditable ? (
            <>
              {onRecipients && (
                <button type="button" className="no-print justify-self-start text-[0.8125rem] font-semibold text-plan hover:underline" onClick={onRecipients}>
                  📨 {cc.length ? 'Modifier les copies' : 'Ajouter des personnes en copie'}
                </button>
              )}
              {(f.copies || !cc.length) && (
                <input id={id} className="fqr-input w-full" value={f.copies} placeholder="Autres copies (sans e-mail), ex. Bureau de contrôle" onChange={(e) => onCopies(e.target.value)} />
              )}
            </>
          ) : (
            (f.copies || !cc.length) && <p className="text-[0.875rem]">{f.copies || '—'}</p>
          )}
        </div>
      </Row>
    )
  }
  return null
}

/** Bloc de réponse : lecture, ou saisie pour le destinataire de ce rôle (et pour l'équipe qui reporte une réponse reçue) */
function AnswerBlock({ f, b, today, onDone }: { f: FqrItem; b: FqrBlock; today: string; onDone: () => Promise<void> }) {
  const v = f.values[b.id]
  const open = (f.status === 'sent' || f.status === 'answered') && !f.replaced_by
  const mine = open && !!b.party && !!f.my_parties?.includes(b.party)
  const manager = f.role === 'manager'
  const onBehalf = manager && !mine
  const who = f.recipients.filter((r) => r.party === b.party)
  const fresh = (): FqrValue & { received?: string } => ({
    text: v?.text ?? '',
    images: v?.images ?? [],
    files: v?.files ?? [],
    check: v?.check ?? null,
    by_name: v?.by ?? (who[0] ? recipientLabel(who[0]) : ''),
    received: v?.at?.slice(0, 10) ?? today,
  })
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(fresh)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const answered = isAnswered(v)
  const skippedBy = !answered ? answerSkipped(f, b.id) : null
  const canEdit = (mine || (manager && open)) && !skippedBy
  const showForm = canEdit && (editing || (mine && !answered))
  useEffect(() => {
    setDraft(fresh())
  }, [v?.at]) // eslint-disable-line react-hooks/exhaustive-deps
  const needCheck = !!b.ask && typeof draft.check !== 'boolean'
  const empty = !(draft.text?.trim() || draft.images?.length || draft.files?.length)
  const save = async () => {
    setBusy(true)
    setErr(null)
    try {
      const value: FqrValue & { received?: string } = { text: draft.text, images: draft.images, files: draft.files, check: draft.check }
      if (onBehalf) Object.assign(value, { by_name: draft.by_name, received: draft.received })
      await api.answerFqr(f.id, b.id, value)
      setEditing(false)
      await onDone()
    } catch (e) {
      setErr(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const upload = (file: File) => api.uploadFqrFile(f.project_id, f.id, file)
  return (
    <section
      id={`blk-${b.id}`}
      className={cx('fqr-answer flex min-w-0 scroll-mt-20 flex-col rounded-md border', mine && !answered && !skippedBy ? 'border-plan ring-1 ring-plan/30' : 'border-line-2')}
    >
      <h3 className="border-b border-line-2 bg-paper px-3 py-1.5 text-center text-[0.75rem] font-bold uppercase">{b.label}</h3>
      <div className="grid flex-1 gap-2 p-3">
        {showForm ? (
          <>
            {onBehalf && (
              <div className="no-print grid gap-2 rounded-md bg-paper p-2 sm:grid-cols-[1fr_auto]">
                <label className="grid gap-0.5 text-[0.75rem] font-medium text-ink-2">
                  Répondu par
                  <input className="field py-1" value={draft.by_name ?? ''} maxLength={120} onChange={(e) => setDraft({ ...draft, by_name: e.target.value })} placeholder="Prénom Nom (société)" />
                </label>
                <label className="grid gap-0.5 text-[0.75rem] font-medium text-ink-2">
                  Reçue le
                  <input type="date" lang="fr" className="field py-1" value={draft.received ?? today} max={today} onChange={(e) => setDraft({ ...draft, received: e.target.value || today })} />
                </label>
              </div>
            )}
            <AutoText
              id={`ans-${b.id}`}
              value={draft.text ?? ''}
              editable
              rows={4}
              placeholder={onBehalf ? 'Réponse reçue (mail, réunion…)' : 'Votre réponse…'}
              onChange={(text) => setDraft({ ...draft, text })}
            />
            <ImageGallery
              paths={draft.images ?? []}
              editable
              label={b.label}
              onChange={(images) => setDraft((d) => ({ ...d, images }))}
              upload={(file) => api.uploadFqrImage(f.project_id, f.id, file)}
            />
            <FileList files={draft.files ?? []} editable onChange={(files) => setDraft((d) => ({ ...d, files }))} upload={upload} />
            {b.ask && <AskBox ask={b.ask} value={draft.check ?? null} required onChange={(check) => setDraft({ ...draft, check })} />}
            {err && <p className="text-[0.75rem] text-bad">{err}</p>}
            <div className="no-print flex flex-wrap items-center justify-end gap-2">
              {needCheck && !empty && <span className="mr-auto text-[0.75rem] text-warn">Répondez oui ou non ci-dessus.</span>}
              {editing && (
                <Button size="sm" variant="ghost" onClick={() => (setEditing(false), setDraft(fresh()))}>
                  Annuler
                </Button>
              )}
              <Button size="sm" variant="primary" icon={busy ? <Spinner /> : <CheckCheck size={14} />} disabled={busy || empty || needCheck} onClick={() => void save()}>
                {onBehalf ? 'Enregistrer la réponse reçue' : 'Envoyer ma réponse'}
              </Button>
            </div>
          </>
        ) : answered ? (
          <>
            {!!v?.text?.trim() && <p className="text-[0.9062rem] leading-relaxed whitespace-pre-wrap">{v.text}</p>}
            {!!v?.images?.length && (
              <div className="fqr-gallery grid grid-cols-2 gap-1.5">
                {v.images.map((p, i) => (
                  <FqrImage key={p} path={p} alt={`${b.label} ${i + 1}`} className="aspect-[4/3]" />
                ))}
              </div>
            )}
            <FileList files={v?.files ?? []} editable={false} />
            {b.ask && <AskBox ask={b.ask} value={v?.check ?? null} />}
            {v?.entered_by && <p className="text-[0.6875rem] text-ink-3">Saisie par {v.entered_by} d’après la réponse reçue</p>}
          </>
        ) : skippedBy ? (
          <p className="text-[0.875rem] text-ink-2 italic">Sans objet : avis du client non sollicité.</p>
        ) : (
          <>
            <p className={cx('text-[0.875rem] text-ink-3 italic', f.status === 'draft' && 'no-print')}>
              {f.status === 'draft'
                ? `Rempli par ${who.length ? recipientsText(who) : partyLabel(b.party)} après l’envoi.`
                : open
                  ? `En attente de réponse${who.length ? ` de ${recipientsText(who)}` : ''}.`
                  : 'Pas de réponse.'}
            </p>
            {b.ask && <AskBox ask={b.ask} value={null} />}
          </>
        )}
        {canEdit && !showForm && (
          <button type="button" className="no-print justify-self-start text-[0.8125rem] font-semibold text-plan hover:underline" onClick={() => (setDraft(fresh()), setEditing(true))}>
            {answered ? '✏️ Modifier la réponse' : manager ? '✏️ Saisir une réponse reçue' : '✏️ Répondre'}
          </button>
        )}
      </div>
      <SignLine small date={v?.at ? fmtFr(v.at.slice(0, 10)) : ''} name={v?.by ?? ''} visa={answered && v?.by ? `✓ ${initials(v.by)}` : ''} />
      {f.due_date && open && !answered && !skippedBy && f.due_date < today && (
        <p className="no-print border-t border-line-2 px-3 py-1 text-[0.75rem] font-semibold text-bad">Retour attendu le {fmtFr(f.due_date)}</p>
      )}
    </section>
  )
}

/** Question oui / non d'une réponse (« Avis du représentant du client à solliciter ») ; à la saisie, un choix obligatoire */
function AskBox({ ask, value, onChange, required }: { ask: string; value: boolean | null; onChange?: (v: boolean) => void; required?: boolean }) {
  if (onChange)
    return (
      <fieldset className="grid gap-1 text-[0.8125rem]">
        <legend className="mb-1 text-ink-2">
          {ask}
          {required && <span className="text-bad"> *</span>}
        </legend>
        <div className="inline-flex justify-self-start overflow-hidden rounded-md border border-line" role="radiogroup" aria-label={ask}>
          {(['oui', 'non'] as const).map((o) => {
            const on = value === (o === 'oui')
            return (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={on}
                className={cx('h-8 min-w-14 px-3 font-semibold transition-colors', on ? 'bg-plan text-white' : 'bg-sheet text-ink-2 hover:bg-paper', o === 'non' && 'border-l border-line')}
                onClick={() => onChange(o === 'oui')}
              >
                {o}
              </button>
            )
          })}
        </div>
        <span className="text-[0.6875rem] text-ink-3">« non » : les réponses suivantes deviennent sans objet · « oui » : leurs destinataires sont prévenus.</span>
      </fieldset>
    )
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem]">
      <span className="text-ink-2">{ask}</span>
      {(['oui', 'non'] as const).map((o) => {
        const on = value === (o === 'oui')
        return (
          <span key={o} className="inline-flex items-center gap-1">
            <span className={cx('grid size-4 place-items-center rounded-sm border border-line text-[0.6875rem] font-bold', on && 'border-ink')}>{on ? 'X' : ''}</span>
            {o}
          </span>
        )
      })}
    </div>
  )
}

/** Cartouche de codification GED (phase, émetteur, activité… n°, indice) ; un morceau « saisi sur chaque FQR » se choisit ici */
function Cartouche({ f, codes, onPick }: { f: FqrItem; codes: FqrCodes; onPick?: (key: string, text: string) => void }) {
  const segs = fqrSegments(codes, f.number, f.indice, f.values)
  // Code enregistré (FQR envoyée) : ses morceaux font foi
  const stored = f.ref && f.status !== 'draft' ? f.ref : ''
  const [copied, setCopied] = useState(false)
  const code = stored || fqrRef(codes, f.number, f.indice, f.values)
  return (
    <footer className="fqr-cartouche border-t-2 border-line px-3 pt-3 pb-2 sm:px-4">
      <div className="flex flex-wrap items-end gap-x-1.5 gap-y-2 sm:gap-x-2">
        {segs.map((s) => (
          <div key={s.key} className="grid justify-items-center gap-0.5">
            {onPick && s.each ? (
              <select
                id={`seg-${s.key}`}
                className={cx('h-6 min-w-14 rounded-sm border bg-sheet px-1 text-[0.75rem] leading-none font-bold sm:text-[0.8125rem]', s.text ? 'border-ink/70' : 'border-warn ring-1 ring-warn/40')}
                value={s.text}
                onChange={(e) => onPick(s.key, e.target.value)}
                aria-label={s.label}
              >
                <option value="">—</option>
                {(s.options ?? []).map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <span className="flex min-w-8 justify-center gap-px sm:min-w-10">
                {(s.text || ' ').split('').map((c, i) => (
                  <span key={i} className="grid h-5 min-w-4 place-items-center border border-ink/70 px-0.5 text-[0.6875rem] font-bold sm:h-6 sm:min-w-5 sm:text-[0.8125rem]">
                    {c.trim()}
                  </span>
                ))}
              </span>
            )}
            <span className="text-[0.5625rem] text-ink-3 sm:text-[0.625rem]">{s.label}</span>
          </div>
        ))}
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 text-[0.75rem] text-ink-3">
        Code GED : <b className="tracking-[0.02em] text-ink">{code}</b>
        <button
          type="button"
          className="no-print rounded px-1 text-[0.75rem] text-plan hover:underline"
          onClick={() => void navigator.clipboard?.writeText(code).then(() => (setCopied(true), window.setTimeout(() => setCopied(false), 1500)))}
        >
          {copied ? '✓ Copié' : '📋 Copier'}
        </button>
      </p>
    </footer>
  )
}

function SendBody({
  f,
  remind,
  noAnswerer,
  codeGaps,
  onCancel,
  onSend,
}: {
  f: FqrItem
  remind: boolean
  noAnswerer: string[]
  codeGaps: string[]
  onCancel: () => void
  onSend: (msg: string) => void
}) {
  const [msg, setMsg] = useState('')
  const missing = new Set(pendingParties(f))
  const to = remind ? f.recipients.filter((r) => missing.has(r.party)) : f.recipients
  const question = f.template.blocks.find((b) => b.type === 'text' && /question/i.test(b.label))
  const checks = remind
    ? []
    : [
        ...(question && !f.values[question.id]?.text?.trim() ? [`${question.label} vide`] : []),
        ...(!f.due_date ? ['Pas de date de retour : le suivi des retards ne pourra pas jouer'] : []),
        ...noAnswerer.map((p) => `Personne pour ${partyLabel(p)}`),
        ...(codeGaps.length ? [`Code GED incomplet : ${codeGaps.join(', ')}`] : []),
      ]
  return (
    <div className="grid gap-3 text-[0.875rem]">
      <p className="text-ink-2">
        {remind ? 'Un e-mail de relance part à ceux qui n’ont pas encore répondu :' : 'Chaque destinataire reçoit un e-mail avec le lien pour lire la FQR et répondre dans son bloc :'}
      </p>
      <ul className="grid gap-1">
        {to.map((r) => (
          <li key={r.email} className="flex flex-wrap items-center gap-x-2">
            <b>{r.name || r.email}</b>
            {r.company && <span className="text-ink-2">{r.company}</span>}
            <span className="rounded-full bg-paper px-1.5 text-[0.75rem] text-ink-2">{partyLabel(r.party)}</span>
            <span className="text-[0.75rem] text-ink-3">{r.email}</span>
          </li>
        ))}
      </ul>
      {checks.length > 0 && (
        <ul className="grid gap-0.5 rounded-md bg-warn-soft px-3 py-2 text-[0.8125rem] text-warn">
          {checks.map((c) => (
            <li key={c}>⚠️ {c}</li>
          ))}
        </ul>
      )}
      <label className="grid gap-1">
        <span className="text-[0.8125rem] font-medium text-ink-2">Message (facultatif)</span>
        <textarea
          className="field min-h-20"
          value={msg}
          maxLength={2000}
          onChange={(e) => setMsg(e.target.value)}
          placeholder={remind ? 'Merci de nous faire un retour rapidement…' : 'Bonjour, vous trouverez ci-joint…'}
        />
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {checks.length ? 'Compléter d’abord' : 'Annuler'}
        </Button>
        <Button variant="primary" icon={<Send size={14} />} disabled={!to.length} onClick={() => onSend(msg.trim())}>
          {remind ? `Relancer (${to.length})` : `Envoyer (${to.length})`}
        </Button>
      </div>
    </div>
  )
}

/** Destinataires : adresse, nom, société, rôle (le bloc de réponse de ce rôle leur revient) ; « Copie » : reçoit sans répondre */
function RecipientsDialog({ f, onClose, onSave }: { f: FqrItem; onClose: () => void; onSave: (rs: FqrRecipient[]) => void }) {
  const parties = answerParties(f.template)
  const options = [...new Set([...parties, ...FQR_PARTIES.map((p) => p.key), COPY_PARTY])]
  const [rows, setRows] = useState<FqrRecipient[]>(f.recipients.length ? f.recipients : [{ email: '', name: '', company: '', party: parties[0] ?? 'MOE' }])
  // Destinataires déjà connus sur le projet : reprise en un geste, et complétion des adresses
  const [known, setKnown] = useState<{ prev: FqrItem | null; people: FqrRecipient[] }>({ prev: null, people: [] })
  useEffect(() => {
    api.listFqr(f.project_id).then(
      (list) => {
        const others = list.filter((x) => x.id !== f.id && x.recipients.length).sort((a, b) => b.number - a.number || b.indice.localeCompare(a.indice))
        const people = new Map<string, FqrRecipient>()
        for (const x of others) for (const r of x.recipients) if (!people.has(r.email)) people.set(r.email, r)
        setKnown({ prev: others[0] ?? null, people: [...people.values()] })
      },
      () => {},
    )
  }, [f.project_id, f.id])
  const set = (i: number, patch: Partial<FqrRecipient>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const onEmail = (i: number, email: string) => {
    const hit = known.people.find((p) => p.email === email.trim().toLowerCase())
    const r = rows[i]
    set(i, hit && !r.name && !r.company ? { email, name: hit.name, company: hit.company, party: hit.party } : { email })
  }
  const valid = rows.filter((r) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email.trim()))
  const blank = rows.every((r) => !r.email.trim())
  return (
    <Dialog open onClose={onClose} title="Destinataires et copies" wide>
      <div className="grid gap-3">
        <p className="text-[0.8125rem] text-ink-2">
          Chacun se connecte avec son adresse et répond dans le bloc de son rôle.{' '}
          {parties.length > 0 && (
            <>
              Rôles qui répondent dans ce modèle : <b>{parties.map(partyLabel).join(', ')}</b>.
            </>
          )}
        </p>
        {blank && known.prev && (
          <button
            type="button"
            className="justify-self-start rounded-md border border-line-2 bg-paper px-2.5 py-1.5 text-[0.8125rem] font-semibold text-plan hover:border-plan"
            onClick={() => setRows(known.prev!.recipients.map((r) => ({ ...r })))}
          >
            ↺ Mêmes destinataires que la N°{String(known.prev.number).padStart(2, '0')} ({known.prev.recipients.length})
          </button>
        )}
        <datalist id="fqr-known-people">
          {known.people.map((p) => (
            <option key={p.email} value={p.email}>
              {recipientLabel(p)}
            </option>
          ))}
        </datalist>
        <ul className="grid gap-2">
          {rows.map((r, i) => (
            <li key={i} className="grid gap-1.5 rounded-md border border-line-2 p-2 sm:grid-cols-[1.4fr_1fr_0.8fr_0.9fr_auto] sm:items-center">
              <input
                className="field py-1.5"
                type="email"
                list="fqr-known-people"
                placeholder="adresse@moe.fr"
                value={r.email}
                onChange={(e) => onEmail(i, e.target.value)}
                aria-label="Adresse e-mail"
              />
              <input className="field py-1.5" placeholder="Prénom Nom" value={r.name} onChange={(e) => set(i, { name: e.target.value })} aria-label="Nom" />
              <input className="field py-1.5" placeholder="Société" value={r.company ?? ''} onChange={(e) => set(i, { company: e.target.value })} aria-label="Société" />
              <select className="field py-1.5" value={r.party} onChange={(e) => set(i, { party: e.target.value })} aria-label="Rôle">
                {options.map((p) => (
                  <option key={p} value={p}>
                    {p === COPY_PARTY ? '📨 Copie (lecture seule)' : `${partyLabel(p)}${parties.includes(p) ? ' 💬' : ''}`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="grid size-8 place-items-center justify-self-end rounded text-ink-3 hover:text-bad"
                aria-label="Retirer"
                onClick={() => setRows(rows.filter((_, j) => j !== i))}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
        {rows.length < 20 && (
          <span className="flex flex-wrap gap-x-4 gap-y-1">
            <button
              type="button"
              className="text-[0.8438rem] font-semibold text-plan hover:underline"
              onClick={() => setRows([...rows, { email: '', name: '', company: '', party: parties.find((p) => !rows.some((r) => r.party === p)) ?? parties[0] ?? 'MOE' }])}
            >
              ＋ Ajouter un destinataire
            </button>
            <button type="button" className="text-[0.8438rem] font-semibold text-plan hover:underline" onClick={() => setRows([...rows, { email: '', name: '', company: '', party: COPY_PARTY }])}>
              ＋ Ajouter une copie
            </button>
          </span>
        )}
        <p className="text-[0.75rem] text-ink-3">💬 : rôle qui répond dans un bloc de la fiche. 📨 Copie : reçoit la FQR à l’envoi et la fiche finale à la clôture, sans y répondre.</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Annuler
          </Button>
          <Button variant="primary" onClick={() => onSave(valid.map((r) => ({ ...r, email: r.email.trim().toLowerCase(), name: r.name.trim(), company: r.company?.trim() || undefined })))}>
            Enregistrer ({valid.length})
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

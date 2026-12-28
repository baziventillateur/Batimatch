// Une FQR : la fiche telle qu'elle sera diffusée (en-tête, question, réponses, cartouche GED).
// L'équipe du projet la rédige en brouillon (enregistrement automatique), l'envoie, relance, clôture ou crée un nouvel indice ;
// chaque destinataire répond dans le bloc de son rôle (texte, images, pièces jointes, oui / non). « PDF » imprime la fiche, nommée par son code.
// Sur téléphone, les actions passent dans une barre en bas de l'écran, l'action attendue à droite.
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Check, CheckCheck, Eye, History, ImagePlus, Lock, LockOpen, Mail, MessageSquare, MoreHorizontal, PenLine, Send, Trash2, Users } from 'lucide-react'
import { readCachedDoc, storeCachedDoc } from '../../lib/docCache'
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
  defaultDueDate,
  fqrAnnexes,
  fqrRef,
  fqrSegments,
  fqrSubject,
  isAnswered,
  missingSegments,
  myFqrState,
  nextFqrIndice,
  partyLabel,
  pendingParties,
  prefillKey,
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
import { InfoTip } from '../cprd/IndiceDialog'
import { AnnexContext, FileList, FqrStatePill, FqrViewer, ImageGallery, imageItem, useFileUrl, useNarrow } from './parts'

type Patch = Partial<Pick<FqrItem, 'values' | 'subject' | 'recipients' | 'copies' | 'due_date' | 'ref' | 'template'>>
/** Nouvelle valeur d'un bloc, ou calcul à partir de la dernière (les envois d'images finissent après la frappe) */
type ValueUpdate = FqrValue | ((old: FqrValue) => FqrValue)
type DialogKind = 'recipients' | 'send' | 'remind' | 'indice' | 'delete' | 'close' | 'modify' | 'finish' | null

/** PDF déjà construits (clé : fiche + version) : la visionneuse se rouvre tout de suite */
const pdfMemo = new Map<string, Blob>()

/** Compte sans nom (adresse e-mail) : « emir.khatmi@… » se lit « Emir Khatmi » */
const nameFromMail = (name: string) =>
  name.includes('@')
    ? name
        .split('@')[0]
        .split(/[._-]+/)
        .filter(Boolean)
        .map((w) => w[0].toUpperCase() + w.slice(1))
        .join(' ')
    : name
const initials = (name: string) =>
  nameFromMail(name)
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
  const [pdfView, setPdfView] = useState<string | null>(null)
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
    if (f && manager) setCtx({ pid: f.project_id, name: f.project_name ?? '', fid: f.id, consult: false, cprd: true })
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

  // Logo des fiches du projet : repris par un brouillon dont le modèle n'a pas de logo (copié dans le dossier de la FQR)
  const logoDone = useRef(false)
  useEffect(() => {
    if (!f || !manager || f.status !== 'draft' || f.replaced_by || f.template.logo || !codes.logo || logoDone.current) return
    logoDone.current = true
    api.copyFqrLogo(f.project_id, f.id, codes.logo).then(
      (logo) => edit({ template: { ...(fRef.current ?? f).template, logo } }),
      () => {},
    )
  }, [codes.logo, f?.id, f?.status, manager]) // eslint-disable-line react-hooks/exhaustive-deps

  // Indices de cette FQR (équipe) : l'historique, du premier au dernier
  const [siblings, setSiblings] = useState<FqrItem[]>([])
  useEffect(() => {
    if (!f || !manager) return
    api.listFqr(f.project_id).then(
      (list) => setSiblings(list.filter((x) => x.number === f.number).sort((a, b) => a.created_at.localeCompare(b.created_at))),
      () => {},
    )
  }, [f?.id, f?.number, manager]) // eslint-disable-line react-hooks/exhaustive-deps
  const [pdfBusy, setPdfBusy] = useState(false)
  // Lien « 📧 Relancer » du suivi : la fenêtre de relance s'ouvre directement
  const [search, setSearch] = useSearchParams()
  useEffect(() => {
    if (search.get('relance') !== '1' || !f || f.role !== 'manager') return
    setSearch({}, { replace: true })
    if (f.status === 'sent' && !f.replaced_by) setDialog('remind')
  }, [f?.id, f?.status]) // eslint-disable-line react-hooks/exhaustive-deps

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
  // Envoyée : figée, sauf si l'équipe l'a rouverte pour modification (cases modifiées datées)
  const reopened = manager && !old && !!f.reopened
  const canEdit = canWrite || reopened
  const canFollow = manager && !old && f.status !== 'closed'
  const setValue = (block: string, u: ValueUpdate) => {
    const cur = fRef.current ?? f
    let v = typeof u === 'function' ? u(cur.values[block] ?? {}) : u
    if (cur.reopened) v = { ...v, edited: today }
    const values = { ...cur.values, [block]: v }
    fRef.current = { ...cur, values }
    edit({ values, subject: fqrSubject({ template: cur.template, values }) })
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
  const accountName = nameFromMail(f.created_by_name || [profile?.firstName, profile?.lastName].filter(Boolean).join(' '))
  // Nom écrit dans le bloc « Date / nom / visa » (pré-rempli avec celui du compte)
  const signBlock = f.template.blocks.find((b) => b.type === 'sign')
  const authorName = (signBlock && f.values[signBlock.id]?.text?.trim()) || accountName
  // Indice suivant en brouillon : il remplacera celui-ci à son envoi
  const pendingNext = siblings.find((x) => x.status === 'draft' && !x.replaced_by && x.id !== f.id)
  const annexes = fqrAnnexes(f)
  const annexNo = (p: string) => annexes.find((a) => a.path === p)?.n

  // ─── PDF de la fiche (téléchargé, ou joint aux e-mails) ───
  const pdfOf = async (over?: Partial<FqrItem>): Promise<Blob> => {
    await flush()
    const cur = fRef.current ?? f
    // Gardé en mémoire et dans le cache de l'appareil tant que la fiche ne change pas
    const key = over ? '' : `fqr-pdf/${cur.id}/${cur.version}/${cur.updated_at}/${cur.status}/${authorName}`
    if (key) {
      const hit = pdfMemo.get(key) ?? (await readCachedDoc(key).catch(() => null))
      if (hit) return hit
    }
    const { buildFqrPdf } = await import('../../lib/fqrPdf')
    const blob = await buildFqrPdf({
      f: { ...cur, ...over },
      codes,
      authorName,
      url: (p) => (/^(data:|blob:|https?:)/.test(p) ? Promise.resolve(p) : api.fqrFileUrl(p).catch(() => null)),
    })
    if (key) {
      for (const k of pdfMemo.keys()) if (k.startsWith(`fqr-pdf/${cur.id}/`)) pdfMemo.delete(k)
      pdfMemo.set(key, blob)
      void storeCachedDoc(key, blob).catch(() => {})
    }
    return blob
  }
  /** Ouvre le PDF de la fiche dans la visionneuse (zoom, téléchargement) */
  const viewPdf = async () => {
    setPdfBusy(true)
    try {
      setPdfView(URL.createObjectURL(await pdfOf()))
    } catch {
      window.print()
    } finally {
      setPdfBusy(false)
    }
  }
  /** Fin de la modification : la fiche est refigée et son PDF (joint aux e-mails) est refait */
  const corrected = Object.values(f.values)
    .map((x) => x?.edited ?? '')
    .sort()
    .pop()
  const hasEdits = !!corrected
  const finishEdit = (notify: boolean) =>
    act(
      async () => {
        // Le PDF corrigé est déposé avant l'e-mail qui le joint
        if (hasEdits) await attachPdf({ reopened: false })
        await api.reopenFqr(f.id, false, notify && hasEdits)
      },
      notify && hasEdits ? '🔒 Fiche refigée · 📨 destinataires prévenus de la correction.' : '🔒 Fiche de nouveau figée.',
    )
  /** Joint le PDF aux prochains e-mails (sans bloquer l'envoi s'il échoue) */
  const attachPdf = async (over?: Partial<FqrItem>) => {
    try {
      await api.setFqrPdf(f.project_id, f.id, await pdfOf(over))
    } catch {
      /* l'e-mail part sans pièce jointe : le lien suffit */
    }
  }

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
  if (reopened)
    main = (
      <Button size="sm" variant="primary" icon={<Lock size={14} />} onClick={() => (hasEdits && f.recipients.length ? setDialog('finish') : void finishEdit(false))}>
        Terminer
      </Button>
    )
  else if (canWrite)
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
    <div className="fqr-sheet mx-auto flex max-w-[900px] flex-col gap-3 pb-16 sm:pb-0">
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
          <Button size="sm" icon={pdfBusy ? <Spinner /> : <Eye size={14} />} onClick={() => void viewPdf()} disabled={pdfBusy} aria-label="PDF" title="Voir la fiche en PDF (zoom, téléchargement)">
            <span className="hidden sm:inline">PDF</span>
          </Button>
          {manager && !old && (f.status === 'sent' || f.status === 'answered') && !reopened && (
            <Button
              size="sm"
              icon={<PenLine size={14} />}
              onClick={() => setDialog('modify')}
              aria-label="Modifier"
              title="La fiche envoyée est figée : la rouvrir pour la corriger, ou passer à l’indice suivant"
            >
              <span className="hidden sm:inline">Modifier</span>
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
      {siblings.length > 1 && (
        <p className="no-print -mt-1 flex flex-wrap items-center gap-1.5 text-[0.75rem] text-ink-3">
          ↻ Indices :
          {siblings.map((x) =>
            x.id === f.id ? (
              <b key={x.id} className="rounded-full bg-plan-soft px-1.5 text-plan">
                {x.indice} (affiché)
              </b>
            ) : (
              <Link key={x.id} to={`/fqr/f/${x.id}`} className={cx('rounded-full border border-line-2 px-1.5 hover:border-plan hover:text-plan', x.replaced_by && 'line-through decoration-ink-3/60')}>
                {x.indice}
              </Link>
            ),
          )}
        </p>
      )}
      {notice && (
        <p className="no-print rounded-md border border-line-2 bg-sheet px-3 py-2 text-[0.8438rem] text-ink-2" role="status">
          {notice}
        </p>
      )}
      {reopened && (
        <p className="no-print flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-[0.8438rem] text-warn">
          <span className="min-w-0 flex-1">
            ✏️ <b>Fiche rouverte pour modification</b> · chaque case modifiée porte la mention « modifié le… ». Les réponses reçues ne changent pas.
          </span>
        </p>
      )}
      {manager && !old && !reopened && (f.status === 'sent' || f.status === 'answered') && (
        <p className="no-print -mt-1 text-[0.75rem] text-ink-3">🔒 Fiche envoyée : figée{corrected ? ` · corrigée le ${fmtFr(corrected)}` : ''}.</p>
      )}
      {!old && pendingNext && manager && (
        <p className="no-print rounded-md border border-dashed border-plan/50 bg-plan-soft/50 px-3 py-2 text-[0.8438rem] text-ink-2">
          📝 L’indice {pendingNext.indice} est en brouillon : il remplacera celui-ci quand vous l’enverrez. D’ici là, les destinataires peuvent encore répondre ici.{' '}
          <Link to={`/fqr/f/${pendingNext.id}`} className="font-semibold text-plan hover:underline">
            Ouvrir l’indice {pendingNext.indice}
          </Link>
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
      <AnnexContext.Provider value={annexNo}>
        <article className="fqr-page rounded-lg border border-line-2 bg-sheet shadow-[var(--shadow-1)]">
          <SheetHeader f={f} />
          <div className="grid gap-0">
            {groupBlocks(f.template.blocks).map((g, i) =>
              Array.isArray(g) ? (
                <div key={`g${i}`} className={cx('fqr-answers grid gap-3 border-t border-line-2 p-3 sm:p-4', g.length > 1 && 'md:grid-cols-2')}>
                  {g.map((b) => (
                    <AnswerBlock key={b.id} f={f} b={b} today={today} onDone={load} prefillEditable={canWrite} onPrefill={(u) => setValue(prefillKey(b.id), u)} />
                  ))}
                </div>
              ) : (
                <Fragment key={g.id}>
                  <Block
                    f={f}
                    b={g}
                    editable={canEdit}
                    followEditable={canFollow}
                    authorName={authorName}
                    accountName={accountName}
                    onValue={(v) => setValue(g.id, v)}
                    onDue={(d) => edit({ due_date: d })}
                    onCopies={(c) => edit({ copies: c })}
                    onRecipients={manager && !old && f.status !== 'closed' ? () => setDialog('recipients') : undefined}
                    delay={codes.delay}
                  />
                </Fragment>
              ),
            )}
          </div>
          <Cartouche f={f} codes={codes} onPick={canWrite ? (key, text) => setValue(segValueKey(key), { text }) : undefined} />
          {annexes.length > 0 && <AnnexSection annexes={annexes} />}
        </article>
      </AnnexContext.Provider>

      {manager && !!f.mails?.length && <MailHistory mails={f.mails} />}

      {pdfView && (
        <FqrViewer
          items={[{ path: pdfView, name: `${(f.ref || `FQR ${String(f.number).padStart(2, '0')}`).replace(/[\\/:*?"<>|]+/g, '-')}.pdf`, kind: 'pdf' }]}
          start={0}
          onClose={() => {
            URL.revokeObjectURL(pdfView)
            setPdfView(null)
          }}
        />
      )}
      <Dialog open={dialog === 'modify'} onClose={() => setDialog(null)} title="Modifier une fiche envoyée">
        <div className="grid gap-2 text-[0.875rem]">
          <p className="text-ink-2">La fiche envoyée est figée. Deux façons de la modifier :</p>
          <button
            type="button"
            className="rounded-md border border-line p-3 text-left hover:border-plan hover:bg-plan-soft/40"
            onClick={() => (setDialog(null), void act(() => api.reopenFqr(f.id, true)))}
          >
            <b>✏️ Rouvrir l’indice {f.indice}</b>
            <span className="block text-[0.8125rem] text-ink-2">Petite correction, même indice. Chaque case modifiée affiche « modifié le… ». Les réponses reçues sont gardées.</span>
          </button>
          <button
            type="button"
            className="rounded-md border border-line p-3 text-left hover:border-plan hover:bg-plan-soft/40"
            onClick={() => (pendingNext ? (setDialog(null), nav(`/fqr/f/${pendingNext.id}`)) : setDialog('indice'))}
          >
            <b>↻ {pendingNext ? `Ouvrir l’indice ${pendingNext.indice} (brouillon)` : `Passer à l’indice ${nextFqrIndice(f.indice)}`}</b>
            <span className="block text-[0.8125rem] text-ink-2">
              La question change vraiment : nouvelle version en brouillon, sans les réponses. L’indice {f.indice} reste consultable dans l’historique.
            </span>
          </button>
        </div>
      </Dialog>
      {dialog === 'recipients' && <RecipientsDialog f={f} people={codes.people ?? []} onClose={() => setDialog(null)} onSave={(recipients) => (edit({ recipients }), setDialog(null))} />}
      <Dialog open={dialog === 'send' || dialog === 'remind'} onClose={() => setDialog(null)} title={dialog === 'remind' ? 'Relancer les destinataires' : 'Envoyer la FQR'}>
        <SendBody
          f={f}
          remind={dialog === 'remind'}
          delay={codes.delay}
          noAnswerer={noAnswerer}
          codeGaps={codeGaps.map((x) => x.label)}
          onCancel={() => setDialog(null)}
          onSend={(msg, sentOn, due) => {
            const remind = dialog === 'remind'
            setDialog(null)
            void act(
              async () => {
                if (!remind) {
                  edit({ due_date: due })
                  await flush()
                  // Le PDF joint montre la fiche telle qu'envoyée : date d'envoi et date de retour
                  await attachPdf({ status: 'sent', sent_at: `${sentOn}T12:00:00`, due_date: due })
                } else await attachPdf()
                return api.sendFqr(f.id, msg, remind ? null : sentOn)
              },
              remind ? '📨 Relance envoyée aux destinataires qui n’ont pas répondu, avec la fiche en PDF.' : '📨 FQR envoyée : chaque destinataire reçoit la fiche en PDF et le lien pour répondre.',
            )
          }}
        />
      </Dialog>
      {dialog === 'finish' && <FinishDialog f={f} onClose={() => setDialog(null)} onConfirm={(notify) => (setDialog(null), void finishEdit(notify))} />}
      {dialog === 'close' && (
        <CloseDialog
          f={f}
          waiting={waiting}
          onClose={() => setDialog(null)}
          onConfirm={(notify) => {
            setDialog(null)
            void act(
              async () => {
                if (notify) await attachPdf({ status: 'closed', closed_at: new Date().toISOString() })
                return api.closeFqr(f.id, notify)
              },
              notify ? '✅ FQR clôturée : la fiche finale part en PDF aux destinataires et aux copies.' : '✅ FQR clôturée.',
            )
          }}
        />
      )}
      <Dialog open={dialog === 'indice'} onClose={() => setDialog(null)} title={`Créer l’indice ${nextFqrIndice(f.indice)}`}>
        <div className="grid gap-3 text-[0.875rem] text-ink-2">
          <p>
            La question est reprise en brouillon à l’indice {nextFqrIndice(f.indice)}, sans les réponses : modifiez-la puis envoyez-la. L’indice {f.indice} reste actif jusqu’à cet envoi, puis il est
            masqué du registre (toujours consultable).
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
  const KIND: Record<string, string> = { sent: 'Envoi', reminder: 'Relance', answered: 'Réponse reçue', closed: 'Fiche finale', modified: 'Fiche corrigée' }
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
/** Fin d'une correction : refiger, et prévenir les destinataires que la fiche a changé sous le même indice */
function FinishDialog({ f, onClose, onConfirm }: { f: FqrItem; onClose: () => void; onConfirm: (notify: boolean) => void }) {
  const [notify, setNotify] = useState(true)
  const fields = f.template.blocks.filter((b) => f.values[b.id]?.edited).map((b) => b.label)
  return (
    <Dialog open onClose={onClose} title="Terminer la modification ?">
      <div className="grid gap-3 text-[0.875rem] text-ink-2">
        <p>
          La fiche est refigée à l’indice {f.indice}.{' '}
          {fields.length > 0 && (
            <>
              Cases modifiées : <b>{fields.join(', ')}</b>.
            </>
          )}
        </p>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-plan)]" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          <span>📨 Prévenir les destinataires et leur envoyer la fiche corrigée ({new Set(f.recipients.map((r) => r.email)).size})</span>
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Continuer à modifier
          </Button>
          <Button variant="primary" icon={<Lock size={14} />} onClick={() => onConfirm(notify)}>
            Terminer
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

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
/** Zone de texte qui grandit avec son contenu, sans barre de défilement ; à l'impression, le texte entier (pas la zone de saisie) */
function AutoText({ value, onChange, placeholder, editable, rows = 2, id }: { value: string; onChange: (v: string) => void; placeholder?: string; editable: boolean; rows?: number; id: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const fit = () => {
      const t = ref.current
      if (!t) return
      t.style.height = 'auto'
      t.style.height = `${t.scrollHeight + 2}px`
    }
    fit()
    const t = ref.current
    if (!t || typeof ResizeObserver === 'undefined') return
    // La largeur change (écran tourné, fenêtre, polices chargées) : on recalcule la hauteur
    let w = t.clientWidth
    const ro = new ResizeObserver(() => {
      if (t.clientWidth !== w) {
        w = t.clientWidth
        fit()
      }
    })
    ro.observe(t)
    return () => ro.disconnect()
  }, [value])
  if (!editable) return value.trim() ? <p className="text-[0.9062rem] leading-relaxed whitespace-pre-wrap">{value}</p> : <p className="text-[0.875rem] text-ink-3 italic">—</p>
  return (
    <>
      <textarea
        id={id}
        ref={ref}
        rows={rows}
        className="fqr-input w-full resize-none overflow-hidden print:hidden"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      <p className="hidden text-[0.9062rem] leading-relaxed whitespace-pre-wrap print:block">{value}</p>
    </>
  )
}

/** Mention d'une case modifiée après l'envoi */
const EditedNote = ({ on }: { on?: string }) => (on ? <span className="fqr-edited block text-[0.6875rem] font-normal text-warn italic">modifié le {fmtFr(on)}</span> : null)

function Row({ label, children, htmlFor, tools, scope, edited }: { label: string; children: ReactNode; htmlFor?: string; tools?: ReactNode; scope?: boolean; edited?: string }) {
  return (
    <div data-paste-scope={scope ? '' : undefined} className="fqr-row group grid gap-1 border-t border-line-2 px-3 py-2.5 sm:grid-cols-[11rem_1fr] sm:gap-3 sm:px-4">
      <div className="flex items-start justify-between gap-2 sm:flex-col sm:justify-start sm:gap-0.5">
        <label htmlFor={htmlFor} className="pt-0.5 text-[0.8125rem] font-semibold text-ink-2 underline decoration-line underline-offset-2">
          {label} :
        </label>
        {tools}
        <EditedNote on={edited} />
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** Icône d'action d'un champ : discrète à la souris tant que le champ n'est pas survolé, toujours visible quand elle est active */
function ToolBtn({ on, label, onClick, children }: { on: boolean; label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={on}
      onClick={onClick}
      className={cx(
        'grid size-7 place-items-center rounded transition-opacity hover:bg-paper hover:text-plan focus-visible:opacity-100',
        on ? 'text-plan' : 'text-ink-3 [@media(pointer:fine)]:opacity-50 [@media(pointer:fine)]:group-focus-within:opacity-100 [@media(pointer:fine)]:group-hover:opacity-100',
      )}
    >
      {children}
    </button>
  )
}

/** Illustrations et commentaire d'un champ (comme dans Formia) : icônes 🖼️ 💬 près du libellé, vignettes et note sous la valeur. Une capture collée (Ctrl+V) dans le champ s'y ajoute */
function useExtras({
  v,
  editable,
  onChange,
  label,
  upload,
  primary,
  annexable,
}: {
  v: FqrValue
  editable: boolean
  onChange: (fn: (old: FqrValue) => FqrValue) => void
  label: string
  upload: (file: Blob) => Promise<string>
  primary?: boolean
  /** Les images peuvent être cochées « Annexe » */
  annexable?: boolean
}) {
  const [img, setImg] = useState(false)
  const [com, setCom] = useState(false)
  const nImg = v.images?.length ?? 0
  const showImg = img || nImg > 0
  const showCom = com || !!v.comment?.trim()
  const tools = editable ? (
    <span className="no-print inline-flex shrink-0 gap-0.5 sm:-ml-1.5">
      <ToolBtn on={showImg} label={`Illustration pour « ${label} »`} onClick={() => setImg((x) => (nImg ? true : !x))}>
        <ImagePlus size={14} />
      </ToolBtn>
      <ToolBtn on={showCom} label={`Commentaire sur « ${label} »`} onClick={() => setCom((x) => (v.comment ? true : !x))}>
        <MessageSquare size={14} />
      </ToolBtn>
    </span>
  ) : null
  const body = (
    <>
      <ImageGallery
        compact
        collapsed={!showImg}
        paths={v.images ?? []}
        editable={editable}
        label={label}
        primary={primary}
        onPasted={() => setImg(true)}
        onChange={(images) => onChange((old) => ({ ...old, images }))}
        upload={upload}
        annex={v.annex ?? []}
        onAnnex={annexable ? (annex) => onChange((old) => ({ ...old, annex })) : undefined}
      />
      {showCom &&
        (editable ? (
          <input
            autoFocus={com && !v.comment}
            className="w-full border-0 border-l-2 border-line bg-transparent py-0.5 pl-2 text-[0.8125rem] italic outline-none focus:border-plan"
            placeholder="💬 Commentaire…"
            maxLength={2000}
            value={v.comment ?? ''}
            aria-label={`Commentaire sur ${label}`}
            onChange={(e) => onChange((old) => ({ ...old, comment: e.target.value }))}
          />
        ) : (
          <p className="text-[0.8125rem] text-ink-2 italic">💬 {v.comment}</p>
        ))}
    </>
  )
  return { tools, body }
}

/** Champ court ou texte de la question, avec ses illustrations et son commentaire */
function FieldBlock({ f, b, editable, onValue }: { f: FqrItem; b: FqrBlock; editable: boolean; onValue: (u: ValueUpdate) => void }) {
  const v = f.values[b.id] ?? {}
  const id = `fqr-${b.id}`
  const ex = useExtras({ v, editable, label: b.label, annexable: true, onChange: (fn) => onValue(fn), upload: (file) => api.uploadFqrImage(f.project_id, f.id, file) })
  return (
    <Row label={b.label} htmlFor={id} tools={ex.tools} scope edited={v.edited}>
      <div className="grid gap-1.5">
        {b.type === 'field' ? (
          editable ? (
            <input id={id} className="fqr-input w-full" value={v.text ?? ''} onChange={(e) => onValue((old) => ({ ...old, text: e.target.value }))} />
          ) : (
            <p className="text-[0.9062rem]">{v.text?.trim() || <span className="text-ink-3 italic">—</span>}</p>
          )
        ) : (
          <AutoText id={id} value={v.text ?? ''} editable={editable} onChange={(text) => onValue((old) => ({ ...old, text }))} />
        )}
        {ex.body}
      </div>
    </Row>
  )
}

/** Pied « Date · Nom · Visa » (comme la fiche papier) */
function SignLine({ date, name, visa, small, edited }: { date: string; name: string; visa: ReactNode; small?: boolean; edited?: string }) {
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
      {edited && (
        <span className="col-span-3">
          <EditedNote on={edited} />
        </span>
      )}
    </p>
  )
}

function Block({
  f,
  b,
  editable,
  followEditable,
  authorName,
  accountName,
  onValue,
  onDue,
  onCopies,
  onRecipients,
  delay,
}: {
  delay: number
  f: FqrItem
  b: FqrBlock
  editable: boolean
  followEditable: boolean
  authorName: string
  accountName: string
  onValue: (u: ValueUpdate) => void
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
  if (b.type === 'field' || b.type === 'text') return <FieldBlock f={f} b={b} editable={editable} onValue={onValue} />
  if (b.type === 'images')
    return editable || v.images?.length ? (
      <div data-paste-scope="" className="border-t border-line-2 px-3 py-2.5 sm:px-4">
        <p className="mb-1.5 text-[0.8125rem] font-semibold text-ink-2">
          {b.label}
          <EditedNote on={v.edited} />
        </p>
        <ImageGallery
          primary={editable}
          paths={v.images ?? []}
          editable={editable}
          label={b.label}
          onChange={(images) => onValue((old) => ({ ...old, images }))}
          upload={(file) => api.uploadFqrImage(f.project_id, f.id, file)}
          annex={v.annex ?? []}
          onAnnex={(annex) => onValue((old) => ({ ...old, annex }))}
        />
      </div>
    ) : null
  if (b.type === 'files')
    return (
      <Row label={b.label} edited={v.edited}>
        {editable || v.files?.length ? (
          <FileList files={v.files ?? []} editable={editable} onChange={(files) => onValue((old) => ({ ...old, files }))} upload={(file) => api.uploadFqrFile(f.project_id, f.id, file)} />
        ) : (
          <p className="text-[0.875rem] text-ink-3 italic">—</p>
        )}
      </Row>
    )
  if (b.type === 'due')
    return (
      <Row label={b.label} htmlFor={id}>
        {f.status === 'draft' ? (
          <p className="text-[0.875rem] text-ink-2">
            📅 <span className="no-print">Calculée à l’envoi : date d’envoi + {delay} j</span>
          </p>
        ) : followEditable ? (
          <input id={id} type="date" lang="fr" className="fqr-input w-44 font-semibold" value={f.due_date ?? ''} onChange={(e) => onDue(e.target.value || null)} />
        ) : (
          <p className="text-[0.9062rem] font-semibold">{f.due_date ? fmtFr(f.due_date) : '—'}</p>
        )}
      </Row>
    )
  if (b.type === 'sign') {
    // Date : celle qu'on écrit, sinon la date d'envoi ; nom : pré-rempli avec le compte ; visa : les initiales
    const date = v.at || f.sent_at?.slice(0, 10) || ''
    const visa = authorName ? <span className="fqr-visa">{initials(authorName)}</span> : ''
    if (!editable) return <SignLine date={date ? fmtFr(date) : '…'} name={authorName || '—'} visa={visa} edited={v.edited} />
    return (
      <div className="fqr-sign flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line-2 px-3 py-1.5 text-[0.8438rem] sm:px-4">
        <label className="flex items-center gap-1.5">
          <b>Date :</b>
          <input
            type="date"
            lang="fr"
            className="fqr-input w-36 py-0.5 print:hidden"
            value={v.at ?? ''}
            title="Vide : la date d’envoi"
            onChange={(e) => onValue((old) => ({ ...old, at: e.target.value || undefined }))}
          />
          <span className="hidden print:inline">{date ? fmtFr(date) : '…'}</span>
          {!v.at && <span className="no-print text-[0.75rem] text-ink-3">date d’envoi</span>}
        </label>
        <label className="flex min-w-[13rem] flex-1 items-center gap-1.5">
          <b>Nom :</b>
          <input
            className="fqr-input min-w-0 flex-1 py-0.5 print:hidden"
            value={v.text ?? accountName}
            maxLength={80}
            placeholder="Prénom Nom"
            onChange={(e) => onValue((old) => ({ ...old, text: e.target.value }))}
          />
          <span className="hidden print:inline">{authorName}</span>
        </label>
        <span title="Vos initiales, apposées comme visa">
          <b>Visa :</b> {visa}
          <EditedNote on={v.edited} />
        </span>
      </div>
    )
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

/** Annexes : les images cochées « Annexe », en grand, à la fin de la fiche (nouvelle page à l'impression) */
function AnnexSection({ annexes }: { annexes: { path: string; label: string; n: number }[] }) {
  const [view, setView] = useState<number | null>(null)
  return (
    <section className="fqr-annexes border-t-2 border-line">
      <h2 className="fqr-heading flex items-baseline gap-2 bg-paper px-3 py-2 text-[0.875rem] font-bold tracking-[0.02em] uppercase sm:px-4">
        Annexes <span className="no-print text-[0.75rem] font-normal tracking-normal text-ink-3 normal-case">🔍 une page par annexe dans le PDF · clic pour ouvrir</span>
      </h2>
      <div className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-4 sm:p-4 print:grid-cols-1">
        {annexes.map((a, i) => (
          <AnnexFigure key={a.path} a={a} onOpen={() => setView(i)} />
        ))}
      </div>
      {view !== null && <FqrViewer items={annexes.map((a) => imageItem(a.path, `Annexe ${a.n}`, 0))} start={view} onClose={() => setView(null)} />}
    </section>
  )
}
function AnnexFigure({ a, onOpen }: { a: { path: string; label: string; n: number }; onOpen: () => void }) {
  const url = useFileUrl(a.path)
  return (
    <figure className="fqr-annex grid gap-1.5">
      <figcaption className="text-[0.8125rem] font-semibold">
        Annexe {a.n} · <span className="font-normal text-ink-2">{a.label}</span>
      </figcaption>
      {url ? (
        <button type="button" className="cursor-zoom-in justify-self-start" aria-label={`Ouvrir l’annexe ${a.n}`} onClick={onOpen}>
          <img src={url} alt={`Annexe ${a.n}`} className="h-28 w-auto rounded border border-line-2 object-contain print:h-auto print:max-h-[255mm] print:w-full" loading="lazy" />
        </button>
      ) : (
        <Spinner />
      )}
    </figure>
  )
}

/** Grande zone « Cliquez ici… » d'un bloc de réponse vide (pas à l'impression) */
function ClickHere({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      className="no-print grid min-h-16 place-items-center rounded-md border border-dashed border-plan/50 bg-plan-soft/40 px-3 py-2 text-center text-[0.8438rem] font-semibold text-plan transition-colors hover:border-plan hover:bg-plan-soft"
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/** Bloc de réponse : lecture, ou saisie pour le destinataire de ce rôle (et pour l'équipe qui reporte une réponse reçue) ;
 * en brouillon, l'équipe peut y pré-remplir une réponse proposée */
function AnswerBlock({
  f,
  b,
  today,
  onDone,
  prefillEditable,
  onPrefill,
}: {
  f: FqrItem
  b: FqrBlock
  today: string
  onDone: () => Promise<void>
  /** Brouillon, équipe : la réponse peut être pré-remplie (texte, illustrations, commentaire) */
  prefillEditable: boolean
  onPrefill: (u: ValueUpdate) => void
}) {
  const v = f.values[b.id]
  const pre = f.values[prefillKey(b.id)] ?? {}
  const hasPre = !!(pre.text?.trim() || pre.images?.length || pre.comment?.trim())
  const open = (f.status === 'sent' || f.status === 'answered') && !f.replaced_by
  const mine = open && !!b.party && !!f.my_parties?.includes(b.party)
  const manager = f.role === 'manager'
  const onBehalf = manager && !mine
  const who = f.recipients.filter((r) => r.party === b.party)
  // Pas encore de réponse : le destinataire part de la réponse proposée par l'équipe (l'équipe qui reporte une réponse reçue part d'une page blanche)
  const fresh = (): FqrValue & { received?: string } => ({
    text: v?.text ?? (mine ? pre.text : undefined) ?? '',
    images: v?.images ?? (mine ? pre.images : undefined) ?? [],
    files: v?.files ?? [],
    annex: v?.annex ?? [],
    check: v?.check ?? null,
    by_name: v?.by ?? (who[0] ? recipientLabel(who[0]) : ''),
    received: v?.at?.slice(0, 10) ?? today,
  })
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(fresh)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [preOpen, setPreOpen] = useState(false)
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
      const value: FqrValue & { received?: string } = {
        text: draft.text,
        images: draft.images,
        files: draft.files,
        check: draft.check,
        annex: (draft.annex ?? []).filter((p) => draft.images?.includes(p)),
      }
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
  const whoText = who.length ? recipientsText(who) : partyLabel(b.party)
  const draftMode = f.status === 'draft' && !f.replaced_by
  const preEditable = prefillEditable && draftMode
  const preEx = useExtras({ v: pre, editable: preEditable, label: b.label, onChange: (fn) => onPrefill(fn), upload: (file) => api.uploadFqrImage(f.project_id, f.id, file) })
  const company = f.created_by_company || 'l’entreprise'
  const startEdit = () => {
    setDraft(fresh())
    setEditing(true)
    window.setTimeout(() => document.getElementById(`ans-${b.id}`)?.focus(), 50)
  }
  return (
    <section
      data-paste-scope=""
      id={`blk-${b.id}`}
      className={cx('fqr-answer flex min-w-0 scroll-mt-20 flex-col rounded-md border', mine && !answered && !skippedBy ? 'border-plan ring-1 ring-plan/30' : 'border-line-2')}
    >
      <h3 className="border-b border-line-2 bg-paper px-3 py-1.5 text-center text-[0.75rem] font-bold uppercase">{b.label}</h3>
      <div className="grid flex-1 content-start gap-2 p-3">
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
            {!answered && hasPre && mine && (
              <p className="no-print rounded-md bg-paper px-2 py-1.5 text-[0.75rem] text-ink-2">
                ✏️ Réponse proposée par {company} : modifiez-la si besoin, puis envoyez.
                {pre.comment?.trim() && <span className="mt-0.5 block italic">💬 {pre.comment}</span>}
              </p>
            )}
            <AutoText
              id={`ans-${b.id}`}
              value={draft.text ?? ''}
              editable
              rows={4}
              placeholder={onBehalf ? 'Réponse reçue (mail, réunion…)' : '✍️ Cliquez ici pour écrire votre réponse…'}
              onChange={(text) => setDraft({ ...draft, text })}
            />
            <ImageGallery
              primary={mine}
              paths={draft.images ?? []}
              editable
              label={b.label}
              onChange={(images) => setDraft((d) => ({ ...d, images }))}
              upload={(file) => api.uploadFqrImage(f.project_id, f.id, file)}
              annex={draft.annex ?? []}
              onAnnex={(annex) => setDraft((d) => ({ ...d, annex }))}
            />
            <FileList primary={mine} files={draft.files ?? []} editable onChange={(files) => setDraft((d) => ({ ...d, files }))} upload={upload} />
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
            <ImageGallery paths={v?.images ?? []} editable={false} label={b.label} annex={v?.annex} />
            <FileList files={v?.files ?? []} editable={false} />
            {b.ask && <AskBox ask={b.ask} value={v?.check ?? null} />}
            {v?.entered_by && <p className="text-[0.6875rem] text-ink-3">Saisie par {v.entered_by} d’après la réponse reçue</p>}
            {canEdit && (
              <button type="button" className="no-print justify-self-start text-[0.8125rem] font-semibold text-plan hover:underline" onClick={startEdit}>
                ✏️ Modifier la réponse
              </button>
            )}
          </>
        ) : skippedBy ? (
          <p className="text-[0.875rem] text-ink-2 italic">Sans objet : avis du client non sollicité.</p>
        ) : draftMode && preEditable ? (
          // Brouillon : l'équipe peut proposer une réponse, que le destinataire retrouvera dans son formulaire
          preOpen || hasPre ? (
            <div className="grid gap-1.5">
              <div className="no-print flex items-start gap-1">
                <span className="flex flex-1 flex-wrap items-center gap-x-1 text-[0.75rem] font-semibold text-ink-2">
                  ✏️ Réponse proposée (facultatif)
                  <InfoTip>{whoText} la retrouve dans son formulaire et peut la modifier avant d’envoyer.</InfoTip>
                </span>
                {preEx.tools}
              </div>
              <p className="hidden text-[0.6875rem] font-semibold print:block">Réponse proposée par {company}</p>
              <AutoText id={`pre-${b.id}`} value={pre.text ?? ''} editable rows={3} placeholder={`Texte proposé à ${whoText}…`} onChange={(text) => onPrefill((old) => ({ ...old, text }))} />
              {preEx.body}
              {b.ask && <AskBox ask={b.ask} value={null} />}
            </div>
          ) : (
            <>
              <ClickHere
                onClick={() => {
                  setPreOpen(true)
                  window.setTimeout(() => document.getElementById(`pre-${b.id}`)?.focus(), 50)
                }}
              >
                <span>
                  ✏️ Cliquez ici pour proposer une réponse
                  <span className="block text-[0.75rem] font-normal text-ink-3">facultatif : {whoText} répond après l’envoi</span>
                </span>
              </ClickHere>
              {b.ask && <AskBox ask={b.ask} value={null} />}
            </>
          )
        ) : (
          <>
            {canEdit ? (
              <ClickHere onClick={startEdit}>{manager ? '✍️ Cliquez ici pour saisir la réponse reçue' : '✍️ Cliquez ici pour répondre'}</ClickHere>
            ) : (
              <p className={cx('text-[0.875rem] text-ink-3 italic', draftMode && 'no-print')}>
                {draftMode ? `Rempli par ${whoText} après l’envoi.` : open ? `En attente de réponse${who.length ? ` de ${recipientsText(who)}` : ''}.` : 'Pas de réponse.'}
              </p>
            )}
            {open && canEdit && who.length > 0 && <p className="no-print text-[0.75rem] text-ink-3 italic">En attente de réponse de {recipientsText(who)}.</p>}
            {manager && hasPre && (
              <div className="no-print grid gap-1 rounded-md bg-paper px-2 py-1.5 text-[0.8125rem] text-ink-2">
                <span className="text-[0.6875rem] font-semibold text-ink-3">Réponse proposée par {company}</span>
                {pre.text?.trim() && <p className="whitespace-pre-wrap">{pre.text}</p>}
                {preEx.body}
              </div>
            )}
            {b.ask && <AskBox ask={b.ask} value={null} />}
          </>
        )}
      </div>
      <SignLine small date={v?.at ? fmtFr(v.at.slice(0, 10)) : ''} name={v?.by ?? ''} visa={answered && v?.by ? <span className="fqr-visa">{initials(v.by)}</span> : ''} />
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
    <div className="fqr-ask flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem]">
      <span className="text-ink-2">{ask}</span>
      <span className="inline-flex items-center gap-3 whitespace-nowrap">
        {(['oui', 'non'] as const).map((o) => {
          const on = value === (o === 'oui')
          return (
            <span key={o} className="inline-flex items-center gap-1">
              <span className={cx('grid size-4 place-items-center rounded-sm border border-line text-[0.6875rem] font-bold', on && 'border-ink')}>{on ? 'X' : ''}</span>
              {o}
            </span>
          )
        })}
      </span>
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
  delay,
  noAnswerer,
  codeGaps,
  onCancel,
  onSend,
}: {
  f: FqrItem
  remind: boolean
  /** Délai de réponse du projet (jours calendaires) */
  delay: number
  noAnswerer: string[]
  codeGaps: string[]
  onCancel: () => void
  onSend: (msg: string, sentOn: string, due: string | null) => void
}) {
  const [msg, setMsg] = useState('')
  const today = todayIso()
  // Date d'envoi (aujourd'hui par défaut, modifiable) ; retour demandé = envoi + délai, recalculé tant qu'on ne l'a pas changé à la main
  const [sentOn, setSentOn] = useState(today)
  const [due, setDue] = useState<string>(defaultDueDate(today, delay))
  const [dueTouched, setDueTouched] = useState(false)
  const missing = new Set(pendingParties(f))
  const to = remind ? f.recipients.filter((r) => missing.has(r.party)) : f.recipients
  const question = f.template.blocks.find((b) => b.type === 'text' && /question/i.test(b.label))
  const empty = f.template.blocks.filter((b) => (b.type === 'field' || b.type === 'text') && b.id !== question?.id && !f.values[b.id]?.text?.trim()).map((b) => b.label)
  const checks = remind
    ? []
    : [
        ...(question && !f.values[question.id]?.text?.trim() ? [`${question.label} vide`] : []),
        ...(empty.length ? [`Cases vides : ${empty.join(', ')}`] : []),
        ...(!due ? ['Pas de date de retour : le suivi des retards ne pourra pas jouer'] : []),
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
      {!remind && (
        <div className="grid grid-cols-2 gap-2 rounded-md bg-paper p-2">
          <label className="grid gap-0.5 text-[0.75rem] font-medium text-ink-2">
            📤 Date d’envoi
            <input
              type="date"
              lang="fr"
              className="field py-1"
              value={sentOn}
              max={today}
              onChange={(e) => {
                const d = e.target.value || today
                setSentOn(d)
                if (!dueTouched) setDue(defaultDueDate(d, delay))
              }}
            />
          </label>
          <label className="grid gap-0.5 text-[0.75rem] font-medium text-ink-2">
            📅 Retour demandé le
            <input type="date" lang="fr" className="field py-1" value={due} min={sentOn} onChange={(e) => (setDue(e.target.value), setDueTouched(true))} />
          </label>
          <p className="col-span-2 text-[0.6875rem] text-ink-3">⏱ +{delay} j calendaires · 📄 PDF joint + lien de réponse</p>
        </div>
      )}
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
        <Button variant="primary" icon={<Send size={14} />} disabled={!to.length} onClick={() => onSend(msg.trim(), sentOn, due || null)}>
          {remind ? `Relancer (${to.length})` : `Envoyer (${to.length})`}
        </Button>
      </div>
    </div>
  )
}

/** Destinataires : adresse, nom, société, rôle (le bloc de réponse de ce rôle leur revient) ; « Copie » : reçoit sans répondre */
function RecipientsDialog({ f, people, onClose, onSave }: { f: FqrItem; people: FqrRecipient[]; onClose: () => void; onSave: (rs: FqrRecipient[]) => void }) {
  const parties = answerParties(f.template)
  const options = [...new Set([...parties, ...FQR_PARTIES.map((p) => p.key), COPY_PARTY])]
  const [rows, setRows] = useState<FqrRecipient[]>(f.recipients.length ? f.recipients : [{ email: '', name: '', company: '', party: parties[0] ?? 'MOE' }])
  // Destinataires déjà connus sur le projet : reprise en un geste, et complétion des adresses
  const [known, setKnown] = useState<{ prev: FqrItem | null; people: FqrRecipient[] }>({ prev: null, people: [] })
  useEffect(() => {
    api.listFqr(f.project_id).then(
      (list) => {
        const others = list.filter((x) => x.id !== f.id && x.recipients.length).sort((a, b) => b.number - a.number || b.indice.localeCompare(a.indice))
        const byMail = new Map<string, FqrRecipient>(people.map((p) => [p.email, p]))
        for (const x of others) for (const r of x.recipients) if (!byMail.has(r.email)) byMail.set(r.email, r)
        setKnown({ prev: others[0] ?? null, people: [...byMail.values()] })
      },
      () => {},
    )
  }, [f.project_id, f.id, people])
  const set = (i: number, patch: Partial<FqrRecipient>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const onEmail = (i: number, email: string) => {
    const hit = known.people.find((p) => p.email === email.trim().toLowerCase())
    const r = rows[i]
    set(i, hit && !r.name && !r.company ? { email, name: hit.name, company: hit.company, party: hit.party } : { email })
  }
  const valid = rows.filter((r) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email.trim()))
  const blank = rows.every((r) => !r.email.trim())
  // Intervenants du projet (onglet Équipe) pas encore dans la liste : ajoutés d'un geste
  const offer = people.filter((p) => !rows.some((r) => r.email.trim().toLowerCase() === p.email))
  const addPerson = (p: FqrRecipient) => setRows([...rows.filter((r) => r.email.trim()), { ...p }])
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
        {offer.length > 0 && (
          <div className="grid gap-1">
            <span className="text-[0.75rem] font-semibold text-ink-2">👷 Intervenants du projet</span>
            <span className="flex flex-wrap gap-1.5">
              {offer.map((p) => (
                <button key={p.email} type="button" className="rounded-full border border-line-2 bg-sheet px-2 py-0.5 text-[0.8125rem] hover:border-plan hover:text-plan" onClick={() => addPerson(p)}>
                  ＋ {recipientLabel(p)} <span className="text-[0.6875rem] text-ink-3">· {p.party === COPY_PARTY ? 'copie' : p.party}</span>
                </button>
              ))}
            </span>
          </div>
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

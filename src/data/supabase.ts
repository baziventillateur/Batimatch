import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { offerMime } from '../lib/offerFiles'
import type { AdminAudience, Backend, McpStatus, FqrProjectInfo, DpgfImportResult, OfferLite, ProjectBundle, ProjectListItem, ProjectPreview, TrashItems } from './backend'
import { storageName, type FileRow } from '../lib/files'
import { companyTrigram, normalizeFqrCodes, normalizeRecipients, normalizeTemplate, type FqrItem, type FqrTemplate } from '../lib/fqr'
import { r2Invoker, uploadToR2 } from '../lib/r2'
import { normalizeCodes, normalizePeople, normalizeRows, type CprdFile, type CprdMailLog, type CprdMember, type CprdNote, type CprdParty, type CprdProjectInfo, type CprdSheet } from '../lib/cprd'
import type { InboxAddress, InboxItemRow, InvitationRow, NotificationRow, SsoRequestRow, CommentRow, LotAccessRow, LotCatalogItem, LotPrivateRow, LotRow, MemberRow, OfferRow, ProfileRow, ProjectRow, QuestionRow, ReviewRow } from './rows'

/** Compte pour lequel les invitations ont déjà été rattachées pendant cette visite */
let claimedFor: string | null = null

// Adresse et clé publique du projet Supabase. La clé « publishable » est faite pour être
// embarquée dans l'application : la sécurité repose sur les règles RLS de la base.
const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? 'https://uhdanxctslncwwmcziba.supabase.co'
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_KEY as string | undefined) ?? 'sb_publishable_JgAIiSsQzux9khoze9Pi1A_tHxfrPMY'

const OFFER_LITE = 'id, lot_id, company_id, source, status, company_name, logo_url, submitted_at, updated_at, version, prices, quantities, discount_pct, discount_amount'

// Mails reçus : sans le texte du mail (lu par l'IA seulement)
const INBOX_COLS = 'id, status, error, from_email, from_name, subject, received_at, original, files, reading, pricing, lot_id, questions, answers, offer_id, created_at, updated_at'

function check<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data
}

export function createSupabaseBackend(): Backend {
  const sb: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  })
  const redirectTo = () => window.location.origin + window.location.pathname
  // Stockage R2 des pièces : actif dès que ses secrets sont posés côté serveur (réponse gardée 10 minutes)
  const r2 = r2Invoker(sb)
  let r2State: { ready: Promise<boolean>; at: number } | null = null
  const r2Ready = () => {
    if (!r2State || Date.now() - r2State.at > 600_000)
      r2State = { at: Date.now(), ready: r2<{ r2: boolean }>({ action: 'config' }).then((c) => !!c.r2, () => false) }
    return r2State.ready
  }
  // Import des offres par e-mail : actions passées à la fonction « offer-inbox » ; le code d'erreur est dans le corps
  const inbox = async (body: Record<string, unknown>) => {
    const { data, error } = await sb.functions.invoke('offer-inbox', { body })
    if (error) {
      const ctx = (error as { context?: Response }).context
      const code = ctx && typeof ctx.json === 'function' ? await ctx.json().then((j: { error?: string }) => j?.error, () => null) : null
      throw new Error(code || 'inbox_failed')
    }
    return data as unknown
  }

  return {
    kind: 'supabase',

    async getUserId() {
      const { data } = await sb.auth.getSession()
      return data.session?.user.id ?? null
    },
    onAuthChange(cb) {
      const { data } = sb.auth.onAuthStateChange((_event, session) => cb(session?.user.id ?? null))
      return () => data.subscription.unsubscribe()
    },
    async signUp(i) {
      const { data, error } = await sb.auth.signUp({
        email: i.email,
        password: i.password,
        options: {
          emailRedirectTo: redirectTo(),
          data: { role: i.role, first_name: i.firstName, last_name: i.lastName, company_name: i.companyName, phone: i.phone },
        },
      })
      if (error) throw error
      return { needsConfirmation: !data.session }
    },
    async signIn(email, password) {
      const { error } = await sb.auth.signInWithPassword({ email, password })
      if (error) throw error
    },
    async requestCode(email, signup) {
      const { error } = await sb.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: !!signup,
          data: signup && { role: signup.role, first_name: signup.firstName, last_name: signup.lastName, company_name: signup.companyName, phone: signup.phone },
        },
      })
      if (error) throw error
    },
    async verifyCode(email, code) {
      const { error } = await sb.auth.verifyOtp({ email, token: code, type: 'email' })
      if (error) throw error
    },
    async signOut() {
      // Les pièces gardées sur l'appareil ne survivent pas à la déconnexion
      await import('../lib/docCache').then((m) => m.clearDocCache()).catch(() => {})
      await sb.auth.signOut()
    },
    async resetPassword(email) {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: redirectTo() })
      if (error) throw error
    },

    onPasswordRecovery(cb) {
      const { data } = sb.auth.onAuthStateChange((event) => event === 'PASSWORD_RECOVERY' && cb())
      return () => data.subscription.unsubscribe()
    },
    async updatePassword(password) {
      const { error } = await sb.auth.updateUser({ password })
      if (error) throw error
    },

    async getProfile(id) {
      return check(await sb.from('profiles').select('*').eq('id', id).maybeSingle()) as ProfileRow | null
    },
    async mcpStatus(limit) {
      const { data, error } = await sb.rpc('mcp_status', { _limit: limit ?? 5 })
      if (error) throw error
      return data as McpStatus
    },
    async setMcpReadOnly(on) {
      const { error } = await sb.rpc('mcp_set_read_only', { _on: on })
      if (error) throw error
    },
    async oauthRequest(id) {
      const { data, error } = await sb.auth.oauth.getAuthorizationDetails(id)
      if (error || !data) throw new Error('Demande de connexion invalide ou expirée. Relancez-la depuis Claude.')
      const d = data as { redirect_url?: string; redirect_to?: string; client?: { name?: string; client_name?: string } }
      const redirect = d.redirect_url ?? d.redirect_to
      return { client: d.client?.name || d.client?.client_name || '', ...(redirect && !d.client ? { redirect } : {}) }
    },
    async oauthDecide(id, approve) {
      const { data, error } = approve ? await sb.auth.oauth.approveAuthorization(id) : await sb.auth.oauth.denyAuthorization(id)
      const d = data as { redirect_url?: string; redirect_to?: string } | null
      const to = d?.redirect_url ?? d?.redirect_to
      if (error || !to) throw new Error('La connexion a échoué. Relancez-la depuis Claude.')
      return to
    },
    async updateProfile(id, patch) {
      // upsert : crée le profil s'il manque (compte créé avant l'installation du schéma)
      return check(await sb.from('profiles').upsert({ id, ...patch }, { onConflict: 'id' }).select('*').single()) as ProfileRow
    },
    async uploadImage(userId, path, file) {
      const full = `${userId}/${path}`
      const { error } = await sb.storage.from('logos').upload(full, file, { upsert: true, contentType: file.type || 'image/webp', cacheControl: '3600' })
      if (error) throw error
      const { data } = sb.storage.from('logos').getPublicUrl(full)
      return `${data.publicUrl}?v=${Date.now()}`
    },

    async listProjects() {
      // Invitations reçues à l'adresse du compte : les lots sont ouverts à la première visite
      const { data: me } = await sb.auth.getUser()
      if (me.user && claimedFor !== me.user.id) {
        claimedFor = me.user.id
        await sb.rpc('claim_invitations').then(() => {}, () => {})
      }
      const projects = check(await sb.from('projects').select('*').is('deleted_at', null).order('created_at', { ascending: false })) as ProjectRow[]
      if (!projects.length) return []
      const ids = projects.map((p) => p.id)
      const lots = check(await sb.from('lots').select('id, project_id, name, code, due_date').in('project_id', ids).is('deleted_at', null).order('position')) as (Pick<LotRow, 'id' | 'name' | 'code' | 'due_date'> & { project_id: string })[]
      const lotIds = lots.map((l) => l.id)
      const offers = lotIds.length
        ? (check(await sb.from('offers').select('id, lot_id, status, company_id').in('lot_id', lotIds)) as ProjectListItem['offers'])
        : []
      const others = [...new Set(projects.filter((p) => p.owner_id !== me.user?.id).map((p) => p.owner_id))]
      const owners = others.length
        ? (((await sb.from('profiles').select('id, company_name, logo_url').in('id', others)).data ?? []) as { id: string; company_name: string; logo_url: string | null }[])
        : []
      return projects.map((project) => {
        const pl = lots.filter((l) => l.project_id === project.id)
        const set = new Set(pl.map((l) => l.id))
        const o = owners.find((x) => x.id === project.owner_id)
        return { project, lots: pl, offers: offers.filter((x) => set.has(x.lot_id)), owner: o && { company_name: o.company_name, logo_url: o.logo_url } }
      })
    },
    async createProject(input) {
      return check(await sb.from('projects').insert(input).select('*').single()) as ProjectRow
    },
    async updateProject(id, patch) {
      check(await sb.from('projects').update(patch).eq('id', id))
    },
    async deleteProject(id) {
      check(await sb.from('projects').update({ deleted_at: new Date().toISOString() }).eq('id', id))
    },
    async listTrash(): Promise<TrashItems> {
      // Les éléments de plus de 30 jours partent définitivement à l'ouverture de la corbeille
      await sb.rpc('purge_my_trash').then(() => {}, () => {})
      const [projects, lots] = await Promise.all([
        sb.from('projects').select('*').not('deleted_at', 'is', null).order('deleted_at', { ascending: false }),
        sb.from('lots').select('*, projects!inner(name)').not('deleted_at', 'is', null).order('deleted_at', { ascending: false }),
      ])
      const rows = check(lots) as (LotRow & { projects: { name: string } })[]
      return {
        projects: check(projects) as ProjectRow[],
        lots: rows.map(({ projects: p, ...l }) => ({ ...l, project_name: p.name })),
      }
    },
    async restoreProject(id) {
      check(await sb.from('projects').update({ deleted_at: null }).eq('id', id))
    },
    async restoreLot(id) {
      check(await sb.from('lots').update({ deleted_at: null }).eq('id', id))
    },
    async purgeProject(id) {
      check(await sb.from('projects').delete().eq('id', id))
    },
    async purgeLot(id) {
      check(await sb.from('lots').delete().eq('id', id))
    },
    async getProject(id): Promise<ProjectBundle> {
      const project = check(await sb.from('projects').select('*').eq('id', id).single()) as ProjectRow
      const [lots, owner, members] = await Promise.all([
        sb.from('lots').select('*').eq('project_id', id).is('deleted_at', null).order('position').order('created_at'),
        sb.from('profiles').select('*').eq('id', project.owner_id).maybeSingle(),
        sb.from('project_members').select('*').eq('project_id', id).order('joined_at'),
      ])
      const lotRows = check(lots) as LotRow[]
      const memberRows = check(members) as MemberRow[]
      const lotIds = lotRows.map((l) => l.id)
      // Les accès de l'entreprise à un lot qu'elle a décliné ne sont pas dans « lots » : on les charge aussi par utilisateur
      const { data: who } = await sb.auth.getUser()
      const myId = who.user?.id ?? '00000000-0000-0000-0000-000000000000'
      const accessFilter = lotIds.length ? `lot_id.in.(${lotIds.join(',')}),user_id.eq.${myId}` : `user_id.eq.${myId}`
      const [privates, access, catalog, offers, profiles] = await Promise.all([
        lotIds.length ? sb.from('lot_private').select('*').in('lot_id', lotIds) : Promise.resolve({ data: [], error: null }),
        sb.from('lot_access').select('*').or(accessFilter),
        sb.rpc('project_lot_catalog', { p_project: id }),
        lotIds.length ? sb.from('offers').select(OFFER_LITE).in('lot_id', lotIds) : Promise.resolve({ data: [], error: null }),
        memberRows.length ? sb.from('profiles').select('*').in('id', memberRows.map((m) => m.user_id)) : Promise.resolve({ data: [], error: null }),
      ])
      const profRows = (check(profiles) ?? []) as ProfileRow[]
      return {
        project,
        owner: (owner.data as ProfileRow | null) ?? null,
        lots: lotRows,
        privates: (check(privates) ?? []) as LotPrivateRow[],
        // Base pas encore mise à jour : on retombe sur l'ancien fonctionnement (tous les lots ouverts)
        catalog: catalog.error
          ? lotRows.map((l) => ({ id: l.id, name: l.name, code: l.code, due_date: l.due_date, status: 'published' as const, line_count: (l.items ?? []).filter((i) => i.kind === 'line').length, access: 'approved' as const }))
          : ((catalog.data ?? []) as LotCatalogItem[]),
        access: access.error ? [] : ((access.data ?? []) as LotAccessRow[]),
        offers: (check(offers) ?? []) as OfferLite[],
        members: memberRows.map((m) => ({ ...m, profile: profRows.find((p) => p.id === m.user_id) ?? null })),
      }
    },
    async projectPreview(code) {
      return (check(await sb.rpc('project_preview', { p_code: code })) as ProjectPreview | null) ?? null
    },
    async trackVisit(kind, source, mobile, installed) {
      await sb.rpc('track_visit', { p_kind: kind, p_source: source, p_mobile: mobile, p_installed: installed })
    },
    async adminAudience() {
      return check(await sb.rpc('admin_audience')) as AdminAudience
    },
    async joinProject(code) {
      return check(await sb.rpc('join_project', { p_code: code })) as string
    },
    async removeMember(projectId, userId) {
      check(await sb.from('project_members').delete().eq('project_id', projectId).eq('user_id', userId))
    },
    async copyProject(id) {
      return check(await sb.rpc('copy_project', { p_project: id })) as string
    },
    async lockProject(id, code) {
      check(await sb.rpc('lock_project', { p_project: id, p_code: code ?? null }))
    },
    async unlockProject(id, code) {
      return check(await sb.rpc('unlock_project', { p_project: id, p_code: code })) as 'ok' | 'wrong' | 'blocked'
    },
    async requestLockReset(id) {
      check(await sb.rpc('request_lock_reset', { p_project: id }))
    },
    async resetLockCode(id, reset, code) {
      return check(await sb.rpc('reset_lock_code', { p_project: id, p_reset: reset, p_code: code })) as 'ok' | 'wrong' | 'expired' | 'blocked'
    },
    async openExampleProject() {
      return check(await sb.rpc('open_example_project')) as string
    },

    async createLot(input) {
      return check(await sb.from('lots').insert(input).select('*').single()) as LotRow
    },
    async updateLot(id, patch) {
      check(await sb.from('lots').update(patch).eq('id', id))
    },
    async deleteLot(id) {
      check(await sb.from('lots').update({ deleted_at: new Date().toISOString() }).eq('id', id))
    },
    async upsertLotPrivate(row) {
      check(await sb.from('lot_private').upsert(row, { onConflict: 'lot_id' }))
    },
    async requestLotAccess(lotId) {
      const { data } = await sb.auth.getUser()
      check(await sb.from('lot_access').insert({ lot_id: lotId, user_id: data.user?.id }))
    },
    async decideLotAccess(lotId, userId, status) {
      check(await sb.from('lot_access').update({ status, decided_at: new Date().toISOString(), comment: null }).eq('lot_id', lotId).eq('user_id', userId))
    },
    async declineLot(lotId, comment) {
      const { data } = await sb.auth.getUser()
      check(await sb.from('lot_access').update({ status: 'declined', comment: comment.trim(), decided_at: new Date().toISOString() }).eq('lot_id', lotId).eq('user_id', data.user?.id ?? ''))
    },
    async getMyLotAccess(lotId) {
      const { data } = await sb.auth.getUser()
      const r = await sb.from('lot_access').select('status, intent_at').eq('lot_id', lotId).eq('user_id', data.user?.id ?? '').maybeSingle()
      return (r.data as Pick<LotAccessRow, 'status' | 'intent_at'> | null) ?? null
    },
    async confirmLotIntent(lotId) {
      check(await sb.rpc('confirm_lot_intent', { p_lot: lotId }))
    },
    async undeclineLot(lotId) {
      const { data } = await sb.auth.getUser()
      check(await sb.from('lot_access').update({ status: 'approved', comment: null, decided_at: new Date().toISOString() }).eq('lot_id', lotId).eq('user_id', data.user?.id ?? ''))
    },
    async listQuestions(lotId) {
      return check(await sb.rpc('list_lot_questions', { p_lot: lotId })) as QuestionRow[]
    },
    async askQuestion(lotId, question) {
      check(await sb.rpc('ask_lot_question', { p_lot: lotId, p_question: question }))
    },
    async answerQuestion(id, answer, isPublic) {
      check(await sb.rpc('answer_lot_question', { p_id: id, p_answer: answer, p_public: isPublic }))
    },
    async setQuestionPublic(id, isPublic) {
      check(await sb.rpc('set_lot_question_public', { p_id: id, p_public: isPublic }))
    },
    async deleteQuestion(id) {
      check(await sb.rpc('delete_lot_question', { p_id: id }))
    },
    async listFiles(projectId, lotId) {
      let q = sb.from('consultation_files').select('*').eq('project_id', projectId)
      q = lotId ? q.or(`lot_id.is.null,lot_id.eq.${lotId}`) : q.is('lot_id', null)
      return check(await q.order('folder').order('name')) as FileRow[]
    },
    async uploadFile({ projectId, lotId, file, folder }, onProgress, signal) {
      // Gros dossiers : Cloudflare R2 (S3) dès qu'il est configuré, sinon le stockage Supabase
      if (await r2Ready()) {
        const key = await uploadToR2(r2, { projectId, lotId, file }, onProgress, signal)
        const row = { project_id: projectId, lot_id: lotId, path: key, name: file.name, folder, size: file.size, mime: file.type || '', storage: 'r2' }
        const { data, error } = await sb.from('consultation_files').insert(row).select('*').single()
        if (error) {
          await r2({ action: 'discard', key }).catch(() => {})
          throw error
        }
        return data as FileRow
      }
      const { data: s } = await sb.auth.getSession()
      const token = s.session?.access_token
      if (!token) throw new Error('Session expirée : reconnectez-vous.')
      const id = crypto.randomUUID()
      const path = `${projectId}/${lotId ?? 'common'}/${id}/${storageName(file.name)}`
      const { Upload } = await import('tus-js-client')
      // Envoi par morceaux de 6 Mo (protocole TUS du stockage Supabase) : reprend après une coupure, suit la progression
      await new Promise<void>((resolve, reject) => {
        const up = new Upload(file, {
          endpoint: `${SUPABASE_URL}/storage/v1/upload/resumable`,
          retryDelays: [0, 2000, 5000, 10000],
          headers: { authorization: `Bearer ${token}`, 'x-upsert': 'false' },
          uploadDataDuringCreation: true,
          removeFingerprintOnSuccess: true,
          chunkSize: 6 * 1024 * 1024,
          metadata: { bucketName: 'consultation-files', objectName: path, contentType: file.type || 'application/octet-stream', cacheControl: '3600' },
          onError: (e) => reject(new Error(/413|too large|exceeded/i.test(String(e)) ? 'Fichier trop volumineux pour le stockage.' : 'L’envoi du fichier a échoué.')),
          onProgress: (sent, total) => onProgress(sent, total),
          onSuccess: () => resolve(),
        })
        signal?.addEventListener('abort', () => {
          up.abort(true).catch(() => {})
          reject(new DOMException('Envoi annulé', 'AbortError'))
        })
        up.start()
      })
      const row = { project_id: projectId, lot_id: lotId, path, name: file.name, folder, size: file.size, mime: file.type || '' }
      const { data, error } = await sb.from('consultation_files').insert(row).select('*').single()
      if (error) {
        await sb.storage.from('consultation-files').remove([path])
        throw error
      }
      return data as FileRow
    },
    async deleteFile(row) {
      if (row.storage === 'r2') {
        await r2({ action: 'delete', id: row.id })
        return
      }
      check(await sb.from('consultation_files').delete().eq('id', row.id))
      await sb.storage.from('consultation-files').remove([row.path])
    },
    async fileUrl(row, download) {
      if (row.storage === 'r2') return (await r2<{ url: string }>({ action: 'url', id: row.id, download: !!download })).url
      const { data, error } = await sb.storage.from('consultation-files').createSignedUrl(row.path, 3600, download ? { download: row.name } : undefined)
      if (error || !data) throw new Error('Fichier introuvable.')
      return data.signedUrl
    },
    async sendOfferCopy(lotId, offerId, version, pdf) {
      const uid = (await sb.auth.getUser()).data.user?.id
      if (!uid) throw new Error('Session expirée : reconnectez-vous.')
      const path = `${lotId}/${uid}/offre-envoyee-v${version}.pdf`
      check(await sb.storage.from('offer-files').upload(path, pdf, { upsert: true, contentType: 'application/pdf' }))
      const { data, error } = await sb.functions.invoke('offer-copy', { body: { offer_id: offerId, pdf_path: path } })
      if (error) throw new Error('La copie par e-mail n’a pas pu partir.')
      return data as { buyer: boolean; company: boolean }
    },
    async importDpgfFile(lotId, file) {
      const data = await new Promise<string>((resolve, reject) => {
        const r = new FileReader()
        r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
        r.onerror = () => reject(new Error('ai_unreadable'))
        r.readAsDataURL(file)
      })
      const { data: out, error } = await sb.functions.invoke('dpgf-import', { body: { lot_id: lotId, name: file.name, data } })
      if (error) {
        // Le code d'erreur est dans le corps de la réponse de la fonction
        const ctx = (error as { context?: Response }).context
        const code = ctx && typeof ctx.json === 'function' ? await ctx.json().then((j: { error?: string }) => j?.error, () => null) : null
        throw new Error(code || 'ai_failed')
      }
      return out as DpgfImportResult
    },
    async startCheckout(priceId) {
      const { data: out, error } = await sb.functions.invoke('stripe-checkout', { body: { price_id: priceId } })
      if (error || !out?.url) {
        const ctx = (error as { context?: Response } | null)?.context
        const code = ctx && typeof ctx.json === 'function' ? await ctx.json().then((j: { error?: string }) => j?.error, () => null) : null
        throw new Error(code || 'stripe_failed')
      }
      return out.url as string
    },
    async inviteCompany(projectId, email, lotIds) {
      return check(await sb.rpc('invite_company', { p_project: projectId, p_email: email, p_lots: lotIds })) as 'sent' | 'example'
    },
    async listInvitations(projectId) {
      const { data, error } = await sb.from('project_invitations').select('id, project_id, email, lot_ids, user_id, created_at, updated_at').eq('project_id', projectId).order('updated_at', { ascending: false })
      return error ? [] : ((data ?? []) as InvitationRow[])
    },
    async remindCompany(lotId, userId) {
      return check(await sb.rpc('remind_company', { p_lot: lotId, p_user: userId })) as 'sent' | 'example'
    },
    async listLotReminders(lotId) {
      const res = await sb.rpc('lot_reminders', { p_lot: lotId })
      return res.error ? [] : ((res.data ?? []) as { user_id: string; last_at: string }[])
    },
    async listNotifications() {
      return check(await sb.from('notifications').select('id, user_id, kind, project_id, lot_id, actor_id, data, read_at, created_at').order('created_at', { ascending: false }).limit(30)) as NotificationRow[]
    },
    async markNotificationsRead(ids) {
      if (ids.length) check(await sb.from('notifications').update({ read_at: new Date().toISOString() }).in('id', ids))
    },
    async requestSso(i) {
      check(await sb.rpc('request_sso', { p_company: i.company, p_contact: i.contact, p_email: i.email, p_phone: i.phone, p_users: i.users, p_provider: i.provider, p_message: i.message }))
    },
    async listSsoRequests() {
      const rows = check(await sb.from('sso_requests').select('*, messages:sso_messages(*)').order('created_at', { ascending: false })) as SsoRequestRow[]
      return rows.map((r) => ({ ...r, messages: [...(r.messages ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at)) }))
    },
    async updateSsoRequest(id, patch) {
      check(await sb.from('sso_requests').update(patch).eq('id', id))
    },
    async sendSsoReply(requestId, subject, body) {
      check(await sb.from('sso_messages').insert({ request_id: requestId, kind: 'reply', subject: subject.trim(), body: body.trim() }))
    },
    async deleteSsoRequest(id) {
      check(await sb.from('sso_requests').delete().eq('id', id))
    },
    async getLot(id) {
      const lot = check(await sb.from('lots').select('*').eq('id', id).single()) as LotRow
      const [project, priv, offers, reviews, comments] = await Promise.all([
        sb.from('projects').select('*').eq('id', lot.project_id).single(),
        sb.from('lot_private').select('*').eq('lot_id', id).maybeSingle(),
        sb.from('offers').select('*').eq('lot_id', id).order('created_at'),
        sb.from('offer_reviews').select('*').eq('lot_id', id),
        sb.from('offer_comments').select('*').eq('lot_id', id).order('created_at'),
      ])
      return {
        project: check(project) as ProjectRow,
        lot,
        priv: (priv.data as LotPrivateRow | null) ?? null,
        offers: check(offers) as OfferRow[],
        reviews: (reviews.data ?? []) as ReviewRow[],
        comments: (comments.data ?? []) as CommentRow[],
      }
    },

    async upsertOffer(row) {
      const { updated_at: _ignored, ...clean } = row
      void _ignored
      check(await sb.from('offers').upsert(clean, { onConflict: 'id' }))
    },
    async deleteOffer(id) {
      check(await sb.from('offers').delete().eq('id', id))
    },
    async uploadOfferFile(lotId, folder, fileName, file) {
      const path = `${lotId}/${folder}/${fileName}`
      const { error } = await sb.storage.from('offer-files').upload(path, file, { contentType: offerMime(fileName) ?? file.type })
      if (error) throw error
      return { path, name: file.name, size: file.size, at: new Date().toISOString() }
    },
    async removeOfferFile(path) {
      const { error } = await sb.storage.from('offer-files').remove([path])
      if (error) throw error
    },
    async listCprd(sheetId) {
      const { data, error } = await sb.rpc('cprd_list', { p_sheet: sheetId ?? null })
      if (error) throw error
      return ((data ?? []) as CprdSheet[]).map((x) => ({ ...x, visa_weeks: Number(x.visa_weeks), ged_url: x.ged_url ?? '', parties: (x.parties ?? []) as CprdParty[], rows: normalizeRows(x.rows), codes: normalizeCodes(x.codes), ...(x.people ? { people: normalizePeople(x.people) } : {}) }))
    },
    async createCprdSheet(input) {
      const { data, error } = await sb.from('cprd_sheets').insert(input).select('id').single()
      if (error) throw error
      return data.id as string
    },
    async updateCprdSheet(id, patch) {
      const { error } = await sb.from('cprd_sheets').update(patch).eq('id', id)
      if (error) throw error
    },
    async deleteCprdSheet(id) {
      const { error } = await sb.from('cprd_sheets').delete().eq('id', id)
      if (error) throw error
    },
    async saveCprdRows(id, rows, version) {
      const { data, error } = await sb.rpc('cprd_save', { p_sheet: id, p_rows: rows, p_version: version })
      if (error) throw error
      return data as number
    },
    async setCprdStatus(id, status, reason) {
      const { error } = await sb.rpc('cprd_set_status', { p_sheet: id, p_status: status, p_reason: reason ?? '' })
      if (error) throw error
    },
    async listCprdProjects() {
      await sb.rpc('cprd_team_claim').then(() => {}, () => {})
      const { data, error } = await sb.rpc('cprd_projects')
      if (error) throw error
      return ((data ?? []) as CprdProjectInfo[]).map((p) => ({ ...p, codes: normalizeCodes(p.codes) }))
    },
    async listCprdTeam(projectId) {
      const { data, error } = await sb.rpc('cprd_team_list', { p_project: projectId })
      if (error) throw error
      return (data ?? []) as CprdMember[]
    },
    async inviteCprdMember(projectId, email, role) {
      const { data, error } = await sb.rpc('cprd_team_invite', { p_project: projectId, p_email: email, p_role: role })
      if (error) throw error
      return data as string
    },
    async setCprdMemberRole(memberId, role) {
      const { error } = await sb.rpc('cprd_team_set_role', { p_member: memberId, p_role: role })
      if (error) throw error
    },
    async removeCprdMember(memberId, transferTo) {
      const { error } = await sb.rpc('cprd_team_remove', { p_member: memberId, p_transfer: transferTo })
      if (error) throw error
    },
    async cprdTeamPreview(token) {
      const { data, error } = await sb.rpc('cprd_team_preview', { p_token: token })
      if (error) throw error
      return (data ?? null) as Awaited<ReturnType<Backend['cprdTeamPreview']>>
    },
    async joinCprdTeam(token) {
      const { data, error } = await sb.rpc('cprd_team_join', { p_token: token })
      if (error) throw error
      return data as string
    },
    async sendCprd(sheetIds, message) {
      const { data, error } = await sb.rpc('cprd_send', { p_sheets: sheetIds, p_message: message })
      if (error) throw error
      return data as Awaited<ReturnType<Backend['sendCprd']>>
    },
    async cprdMailLog(sheetId) {
      const { data, error } = await sb.rpc('cprd_mail_log', { p_sheet: sheetId })
      if (error) throw error
      return (data ?? []) as CprdMailLog[]
    },
    async setCprdSettings(projectId, weekly, pausedUntil) {
      const { error } = await sb.rpc('cprd_settings_set', { p_project: projectId, p_weekly: weekly, p_paused_until: pausedUntil })
      if (error) throw error
    },
    async setCprdCodes(projectId, codes) {
      const { error } = await sb.rpc('cprd_codes_set', { p_project: projectId, p_codes: normalizeCodes(codes) })
      if (error) throw error
    },
    async fqrProjects() {
      const { data, error } = await sb.rpc('fqr_projects')
      if (error) throw error
      return ((data ?? []) as FqrProjectInfo[]).map((p) => ({ ...p, codes: normalizeFqrCodes(p.codes, companyTrigram(p.company)) }))
    },
    async listFqr(projectId, itemId) {
      const { data, error } = await sb.rpc('fqr_list', { p_project: projectId ?? null, p_item: itemId ?? null })
      if (error) throw error
      return ((data ?? []) as FqrItem[]).map((f) => ({ ...f, template: normalizeTemplate(f.template), values: f.values ?? {}, recipients: normalizeRecipients(f.recipients), my_parties: f.my_parties ?? [] }))
    },
    async createFqr(projectId, template, ref, init) {
      const { data, error } = await sb.rpc('fqr_create', { p_project: projectId, p_template: { ...template, logo: '' }, p_ref: ref })
      if (error) throw error
      const id = data as string
      // Le logo (du modèle, sinon du projet) suit la fiche, dans son dossier : lisible par ses destinataires
      const src = template.logo || init?.logo || ''
      let logo = ''
      if (src) logo = await this.copyFqrLogo(projectId, id, src).catch(() => '')
      const patch: Record<string, unknown> = {}
      if (logo) patch.template = { ...template, logo }
      if (init?.due_date !== undefined) patch.due_date = init.due_date
      if (init?.indice) patch.indice = init.indice
      if (Object.keys(patch).length) await sb.rpc('fqr_save', { p_id: id, p_patch: patch, p_version: 1 })
      return id
    },
    async copyFqrLogo(projectId, fqrId, src) {
      const to = `${projectId}/${fqrId}/logo-${crypto.randomUUID().slice(0, 8)}.${(src.split('.').pop() || 'png').replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'png'}`
      const { error } = await sb.storage.from('fqr-files').copy(src, to)
      if (error) throw error
      return to
    },
    async uploadFqrProjectLogo(projectId, file) {
      const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '')
      const path = `${projectId}/${crypto.randomUUID()}/logo.${ext}`
      const { error } = await sb.storage.from('fqr-files').upload(path, file, { contentType: file.type || 'image/png' })
      if (error) throw error
      return path
    },
    async setFqrPdf(projectId, fqrId, pdf) {
      const path = `${projectId}/${fqrId}/fiche-${Date.now()}.pdf`
      const { error } = await sb.storage.from('fqr-files').upload(path, pdf, { contentType: 'application/pdf' })
      if (error) throw error
      const { error: e } = await sb.rpc('fqr_set_pdf', { p_id: fqrId, p_path: path })
      if (e) throw e
    },
    async saveFqr(id, patch, version) {
      const { data, error } = await sb.rpc('fqr_save', { p_id: id, p_patch: patch, p_version: version })
      if (error) throw error
      return data as number
    },
    async sendFqr(id, message, sentOn) {
      const { data, error } = await sb.rpc('fqr_send_dated', { p_id: id, p_message: message, p_sent: sentOn ?? null })
      if (error) throw error
      return data as number
    },
    async answerFqr(id, block, value) {
      const { error } = await sb.rpc('fqr_answer', { p_id: id, p_block: block, p_value: value })
      if (error) throw error
    },
    async setFqrStatus(id, status) {
      const { error } = await sb.rpc('fqr_set_status', { p_id: id, p_status: status })
      if (error) throw error
    },
    async reopenFqr(id, open, notify) {
      const { data, error } = await sb.rpc('fqr_reopen', { p_id: id, p_open: open, p_notify: !!notify })
      if (error) throw error
      return data as number
    },
    async closeFqr(id, notify) {
      const { data, error } = await sb.rpc('fqr_close', { p_id: id, p_notify: notify })
      if (error) throw error
      return Number(data ?? 0)
    },
    async newFqrIndice(id) {
      const { data, error } = await sb.rpc('fqr_new_indice', { p_id: id })
      if (error) throw error
      return data as string
    },
    async deleteFqr(id) {
      const { error } = await sb.rpc('fqr_delete', { p_id: id })
      if (error) throw error
    },
    async setFqrCodes(projectId, codes) {
      const { error } = await sb.rpc('fqr_codes_set', { p_project: projectId, p_codes: normalizeFqrCodes(codes) })
      if (error) throw error
    },
    async listFqrTemplates() {
      const { data, error } = await sb.from('fqr_templates').select('id, name, title, logo, blocks, updated_at').order('name')
      if (error) throw error
      return (data ?? []).map((t) => normalizeTemplate(t))
    },
    async saveFqrTemplate(t) {
      const clean = normalizeTemplate(t)
      const row = { name: clean.name, title: clean.title, logo: clean.logo, blocks: clean.blocks }
      const isNew = !/^[0-9a-f-]{36}$/i.test(t.id)
      const q = isNew ? sb.from('fqr_templates').insert(row) : sb.from('fqr_templates').update(row).eq('id', t.id)
      const { data, error } = await q.select('id, name, title, logo, blocks, updated_at').single()
      if (error) throw error
      return normalizeTemplate(data) as FqrTemplate
    },
    async deleteFqrTemplate(id) {
      const { error } = await sb.from('fqr_templates').delete().eq('id', id)
      if (error) throw error
    },
    async uploadFqrImage(projectId, fqrId, file) {
      const ext = (file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '')
      const path = `${projectId}/${fqrId}/${crypto.randomUUID()}.${ext}`
      const { error } = await sb.storage.from('fqr-files').upload(path, file, { contentType: file.type || 'image/jpeg' })
      if (error) throw error
      return path
    },
    async uploadFqrFile(projectId, fqrId, file) {
      if (file.size > 15 * 1024 * 1024) throw new Error('fqr_file_size')
      const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'bin'
      const path = `${projectId}/${fqrId}/${crypto.randomUUID()}.${ext}`
      const { error } = await sb.storage.from('fqr-files').upload(path, file, { contentType: file.type || 'application/octet-stream' })
      if (error) throw error
      return { path, name: file.name.slice(0, 200), size: file.size }
    },
    async uploadFqrLogo(file) {
      const { data: u } = await sb.auth.getUser()
      if (!u.user) throw new Error('fqr_auth')
      const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '')
      const path = `tpl/${u.user.id}/${crypto.randomUUID()}.${ext}`
      const { error } = await sb.storage.from('fqr-files').upload(path, file, { contentType: file.type || 'image/png' })
      if (error) throw error
      return path
    },
    async fqrFileUrl(path) {
      const { data, error } = await sb.storage.from('fqr-files').createSignedUrl(path, 3600)
      if (error) throw error
      return data.signedUrl
    },
    async fqrPreview(id) {
      const { data, error } = await sb.rpc('fqr_preview', { p_item: id })
      if (error) return null
      return (data as { project_name: string; number: number } | null) ?? null
    },
    async projectLotList(projectId) {
      const { data, error } = await sb.from('cprd_settings').select('codes').eq('project_id', projectId).maybeSingle()
      if (error) throw error
      return normalizeCodes(data?.codes).lots
    },
    async cprdPreview(token) {
      const { data, error } = await sb.rpc('cprd_preview', { p_token: token })
      if (error) throw error
      return (data as { company_name: string; project_name: string } | null) ?? null
    },
    async joinCprd(token) {
      const { data, error } = await sb.rpc('cprd_join', { p_token: token })
      if (error) throw error
      return data as string
    },
    async listCprdNotes(sheetId) {
      const { data, error } = await sb.from('cprd_notes').select('*').eq('sheet_id', sheetId).order('created_at')
      if (error) throw error
      return (data ?? []) as CprdNote[]
    },
    async addCprdNote({ sheetId, rowId, party, body, images }) {
      const paths: string[] = []
      for (const f of images.slice(0, 8)) {
        const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '')
        const path = `${sheetId}/${crypto.randomUUID()}.${ext}`
        const { error } = await sb.storage.from('cprd-files').upload(path, f, { contentType: f.type || 'image/png' })
        if (error) throw error
        paths.push(path)
      }
      const { data, error } = await sb.from('cprd_notes').insert({ sheet_id: sheetId, row_id: rowId, party, body, images: paths }).select('*').single()
      if (error) throw error
      return data as CprdNote
    },
    async deleteCprdNote(id) {
      const { error } = await sb.from('cprd_notes').delete().eq('id', id)
      if (error) throw error
    },
    async cprdFileUrl(path) {
      const { data, error } = await sb.storage.from('cprd-files').createSignedUrl(path, 3600)
      if (error) throw error
      return data.signedUrl
    },
    async uploadCprdFile(sheetId, file): Promise<CprdFile> {
      const path = `${sheetId}/docs/${crypto.randomUUID()}.pdf`
      const { error } = await sb.storage.from('cprd-files').upload(path, file, { contentType: 'application/pdf' })
      if (error) throw error
      return { path, name: file.name.slice(0, 200), size: file.size }
    },
    async inboxAddress() {
      return (await inbox({ action: 'address' })) as InboxAddress
    },
    async setInboxSender(change) {
      return ((await inbox({ action: 'senders', ...change })) as { senders: string[] }).senders
    },
    async listInbox() {
      const { data, error } = await sb.from('inbox_items').select(INBOX_COLS).order('created_at', { ascending: false }).limit(100)
      if (error) throw error
      return (data ?? []) as unknown as InboxItemRow[]
    },
    async inboxAction(id, action) {
      await inbox({ action, id })
    },
    async importInboxItem(id, answers) {
      return (await inbox({ action: 'import', id, answers })) as { status: 'imported' | 'to_price'; offer_id?: string; project_id?: string; lot_id?: string }
    },
    async inboxFileUrl(path, download) {
      const { data, error } = await sb.storage.from('inbox-files').createSignedUrl(path, 3600, download ? { download } : undefined)
      if (error) throw error
      return data.signedUrl
    },
    async offerFileUrl(path, download) {
      const { data, error } = await sb.storage.from('offer-files').createSignedUrl(path, 300, download ? { download } : undefined)
      if (error || !data) throw error ?? new Error('Fichier introuvable.')
      return data.signedUrl
    },
    async upsertReview(row) {
      check(await sb.from('offer_reviews').upsert(row, { onConflict: 'offer_id' }))
    },
    async addComment(row) {
      const { data: s } = await sb.auth.getSession()
      return check(await sb.from('offer_comments').insert({ ...row, author_id: s.session?.user.id }).select('*').single()) as CommentRow
    },
    async deleteComment(id) {
      check(await sb.from('offer_comments').delete().eq('id', id))
    },
  }
}

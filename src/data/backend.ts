import type { FqrCodes, FqrFile, FqrItem, FqrTemplate, FqrValue } from '../lib/fqr'
import type { CprdCode, CprdCodes, CprdFile, CprdMailLog, CprdMember, CprdNote, CprdParty, CprdPerson, CprdProjectInfo, CprdRow, CprdSheet, CprdStatus } from '../lib/cprd'
import type { InboxAddress, InboxAnswers, InboxItemRow, InvitationRow, AccessStatus, CommentRow, NotificationRow, SsoRequestInput, SsoRequestRow, SsoStatus, LotAccessRow, LotCatalogItem, LotPrivateRow, LotRow, LotStatus, MemberRow, OfferRow, ProfileRow, ProjectRow, QuestionRow, ReviewRow } from './rows'
import type { Role, TechNote } from '../lib/types'
import type { FileRow } from '../lib/files'

/** Contenu de la corbeille de l'acheteur */
export interface TrashItems {
  projects: ProjectRow[]
  lots: (LotRow & { project_name: string })[]
}

export interface SignUpInput {
  email: string
  password: string
  role: Role
  firstName: string
  lastName: string
  companyName: string
  phone: string
}

/** Offre vue depuis la page d'un projet (sans le détail des prix) */
export type OfferLite = Pick<OfferRow, 'id' | 'lot_id' | 'company_id' | 'source' | 'status' | 'company_name' | 'logo_url' | 'submitted_at' | 'updated_at' | 'version'> & {
  prices: OfferRow['prices']
  quantities?: OfferRow['quantities']
  discount_pct: number
  discount_amount?: number
}

export interface ProjectBundle {
  project: ProjectRow
  owner: ProfileRow | null
  lots: LotRow[]
  /** Données privées des lots (acheteur seulement) */
  privates: LotPrivateRow[]
  /** Offres visibles : toutes les offres envoyées (acheteur) ou ses propres offres (entreprise) */
  offers: OfferLite[]
  /** Lots visibles par l'entreprise (publiés ou suspendus), avec l'état de sa demande d'accès */
  catalog: LotCatalogItem[]
  /** Demandes d'accès aux lots (acheteur : toutes ; entreprise : les siennes) */
  access: LotAccessRow[]
  /** Entreprises inscrites au projet (acheteur seulement) */
  members: (MemberRow & { profile: ProfileRow | null })[]
}

export interface ProjectListItem {
  project: ProjectRow
  lots: Pick<LotRow, 'id' | 'name' | 'code' | 'due_date'>[]
  offers: Pick<OfferRow, 'id' | 'lot_id' | 'status' | 'company_id'>[]
  /** Acheteur du projet : entreprise et logo, pour les projets où l'on est consulté */
  owner?: { company_name: string; logo_url: string | null }
}

export interface LotBundle {
  project: ProjectRow
  lot: LotRow
  priv: LotPrivateRow | null
  offers: OfferRow[]
  reviews: ReviewRow[]
  comments: CommentRow[]
}

export interface ProjectPreview {
  name: string
  buyer: string
  logo_url: string | null
  lots: number
  due: string | null
}

export interface AdminAudience {
  d7: number
  d30: number
  mobile30: number
  installed30: number
  invites30: number
  signups30: number
  accounts: number
  buyers: number
  projects: number
  pro: number
  sources: { source: string; n: number }[]
  days: { day: string; n: number }[]
}

/** Résultat de l'import d'un DPGF par l'IA */
export type DpgfImportResult = { rows: string[][]; truncated: boolean; doc_total?: number | null; left: number }

/** Projet où l'on gère des FQR */
export interface FqrProjectInfo {
  id: string
  name: string
  codes: FqrCodes
  admin: boolean
  /** Société du projet (entreprise générale) : trigramme proposé pour l'émetteur */
  company?: string
}

export interface Backend {
  readonly kind: 'supabase' | 'mock'
  // Authentification
  getUserId(): Promise<string | null>
  onAuthChange(cb: (userId: string | null) => void): () => void
  signUp(input: SignUpInput): Promise<{ needsConfirmation: boolean }>
  signIn(email: string, password: string): Promise<void>
  /** Envoie un code de connexion par email. Avec `signup`, crée le compte s'il n'existe pas encore. */
  requestCode(email: string, signup?: Omit<SignUpInput, 'email' | 'password'>): Promise<void>
  verifyCode(email: string, code: string): Promise<void>
  signOut(): Promise<void>
  resetPassword(email: string): Promise<void>
  /** Appelé quand l'utilisateur revient par le lien « mot de passe oublié » */
  onPasswordRecovery(cb: () => void): () => void
  updatePassword(password: string): Promise<void>
  // Profil
  getProfile(id: string): Promise<ProfileRow | null>
  updateProfile(id: string, patch: Partial<ProfileRow>): Promise<ProfileRow>
  /** Connecteur Claude : réglage et dernières actions du compte */
  mcpStatus(limit?: number): Promise<McpStatus>
  setMcpReadOnly(on: boolean): Promise<void>
  /** Demande d'accès d'un connecteur (serveur OAuth) : nom du client, ou adresse de retour si déjà accordé */
  oauthRequest(id: string): Promise<{ client: string; redirect?: string }>
  /** Accorde ou refuse l'accès ; renvoie l'adresse où repartir */
  oauthDecide(id: string, approve: boolean): Promise<string>
  uploadImage(userId: string, path: string, file: Blob): Promise<string>
  // Projets
  listProjects(): Promise<ProjectListItem[]>
  createProject(input: Pick<ProjectRow, 'name' | 'reference' | 'description'> & Partial<Pick<ProjectRow, 'address' | 'lat' | 'lng'>>): Promise<ProjectRow>
  updateProject(id: string, patch: Partial<Pick<ProjectRow, 'name' | 'reference' | 'description' | 'address' | 'lat' | 'lng'>>): Promise<void>
  /** Met le projet à la corbeille (restauration possible). */
  deleteProject(id: string): Promise<void>
  /** Liste les projets et lots à la corbeille de l'acheteur. */
  listTrash(): Promise<TrashItems>
  restoreProject(id: string): Promise<void>
  restoreLot(id: string): Promise<void>
  /** Suppression définitive (la corbeille ne la rattrape pas). */
  purgeProject(id: string): Promise<void>
  purgeLot(id: string): Promise<void>
  /** Acheteur : copie complète d'un projet (lots en brouillon, offres comprises). Renvoie l'identifiant de la copie. */
  copyProject(id: string): Promise<string>
  /** Verrouille le projet. Le code n'est demandé qu'au premier verrouillage (erreur « lock_code_required » sinon). */
  lockProject(id: string, code?: string): Promise<void>
  unlockProject(id: string, code: string): Promise<'ok' | 'wrong' | 'blocked'>
  /** Code oublié : envoie par e-mail un code à usage unique */
  requestLockReset(id: string): Promise<void>
  resetLockCode(id: string, reset: string, code: string): Promise<'ok' | 'wrong' | 'expired' | 'blocked'>
  getProject(id: string): Promise<ProjectBundle>
  joinProject(code: string): Promise<string>
  /** Aperçu public d'un projet à partir de son code (lien d'invitation) ; null si le code est inconnu */
  projectPreview(code: string): Promise<ProjectPreview | null>
  /** Mesure d'audience sans cookie : une ligne anonyme par ouverture */
  trackVisit(kind: 'accueil' | 'invitation' | 'appli', source: string, mobile: boolean, installed: boolean): Promise<void>
  /** Administrateur : chiffres d'audience et d'usage */
  adminAudience(): Promise<AdminAudience>
  removeMember(projectId: string, userId: string): Promise<void>
  /** Acheteur : ouvre son projet exemple, en le créant à partir du modèle s'il n'en a pas encore */
  openExampleProject(): Promise<string>
  // Lots
  createLot(input: Pick<LotRow, 'project_id' | 'name' | 'code' | 'due_date' | 'description' | 'items' | 'position'> & { id?: string; status?: LotStatus }): Promise<LotRow>
  updateLot(id: string, patch: Partial<Pick<LotRow, 'name' | 'code' | 'description' | 'due_date' | 'items' | 'position' | 'status'>>): Promise<void>
  /** Met le lot à la corbeille (restauration possible). */
  deleteLot(id: string): Promise<void>
  upsertLotPrivate(row: LotPrivateRow): Promise<void>
  getLot(id: string): Promise<LotBundle>
  /** Entreprise : demander l'accès à un lot publié */
  requestLotAccess(lotId: string): Promise<void>
  /** Acheteur : accepter ou refuser une entreprise sur un lot */
  decideLotAccess(lotId: string, userId: string, status: Exclude<AccessStatus, 'pending' | 'declined'>): Promise<void>
  /** Entreprise : ne pas répondre à un lot accessible, avec un motif obligatoire */
  declineLot(lotId: string, comment: string): Promise<void>
  /** Entreprise : son accès au lot (statut, intention de répondre) */
  getMyLotAccess(lotId: string): Promise<Pick<LotAccessRow, 'status' | 'intent_at'> | null>
  /** Entreprise : prévient l'acheteur qu'elle répondra au lot */
  confirmLotIntent(lotId: string): Promise<void>
  /** Entreprise : revenir sur un « ne pas répondre » */
  undeclineLot(lotId: string): Promise<void>
  /** Acheteur : relance par e-mail une entreprise acceptée qui n'a pas encore répondu. « example » : projet exemple, rien n'est envoyé. */
  remindCompany(lotId: string, userId: string): Promise<'sent' | 'example'>
  /**
   * Acheteur (bêta) : fait lire un DPGF PDF ou Excel par l'IA. Renvoie les lignes [N°, désignation, unité, quantité, PU budget],
   * si la lecture est incomplète (truncated) et le total général HT écrit sur le document (doc_total), s'il y en a un.
   */
  importDpgfFile(lotId: string, file: File): Promise<DpgfImportResult>
  /** Questions-réponses d'un lot (l'acheteur voit tout ; l'entreprise ses questions et les échanges publiés) */
  listQuestions(lotId: string): Promise<QuestionRow[]>
  askQuestion(lotId: string, question: string): Promise<void>
  /** Acheteur : répond, et publie ou non l'échange pour toutes les entreprises du lot */
  answerQuestion(id: string, answer: string, isPublic: boolean): Promise<void>
  setQuestionPublic(id: string, isPublic: boolean): Promise<void>
  deleteQuestion(id: string): Promise<void>
  /** Dossier de consultation : pièces communes du projet, plus celles du lot si un lot est donné */
  listFiles(projectId: string, lotId?: string | null): Promise<FileRow[]>
  /** Dépose une pièce (envoi par morceaux, avec progression) ; lotId null = pièce commune à tous les lots */
  uploadFile(input: { projectId: string; lotId: string | null; file: File; folder: string }, onProgress: (sent: number, total: number) => void, signal?: AbortSignal): Promise<FileRow>
  deleteFile(row: FileRow): Promise<void>
  /** Adresse temporaire pour lire ou télécharger une pièce */
  fileUrl(row: FileRow, download?: boolean): Promise<string>
  /** Après l'envoi d'une offre : PDF déposé, avis à l'acheteur et copie à l'entreprise (avec la notice technique) */
  sendOfferCopy(lotId: string, offerId: string, version: number, pdf: Blob): Promise<{ buyer: boolean; company: boolean }>
  /** Acheteur : ouvre le paiement Stripe Checkout d'une formule (prix Batimatch Pro) ; renvoie l'URL */
  startCheckout(priceId: string): Promise<string>
  /** Acheteur : invite une adresse e-mail sur des lots du projet (e-mail avec le lien pour répondre) */
  inviteCompany(projectId: string, email: string, lotIds: string[]): Promise<'sent' | 'example'>
  /** Acheteur : invitations envoyées sur le projet */
  listInvitations(projectId: string): Promise<InvitationRow[]>
  /** Acheteur : date de la dernière relance par entreprise sur un lot */
  listLotReminders(lotId: string): Promise<{ user_id: string; last_at: string }[]>
  /** Alertes de la cloche, les plus récentes d'abord */
  listNotifications(): Promise<NotificationRow[]>
  markNotificationsRead(ids: string[]): Promise<void>
  // Connexion SSO des entreprises
  /** Demande d'activation du SSO, possible sans compte depuis la page de connexion */
  requestSso(input: SsoRequestInput): Promise<void>
  /** Administrateur : toutes les demandes avec leurs e-mails, les plus récentes d'abord */
  listSsoRequests(): Promise<SsoRequestRow[]>
  updateSsoRequest(id: string, patch: { status?: SsoStatus; admin_note?: string }): Promise<void>
  /** Administrateur : envoie un e-mail à l'entreprise et le garde dans l'historique de la demande */
  sendSsoReply(requestId: string, subject: string, body: string): Promise<void>
  deleteSsoRequest(id: string): Promise<void>
  // Offres
  upsertOffer(row: OfferRow): Promise<void>
  deleteOffer(id: string): Promise<void>
  /** Dépose la notice technique (PDF) d'une offre. `folder` = compte de l'entreprise, ou « manual » pour une offre saisie par l'acheteur. */
  uploadOfferFile(lotId: string, folder: string, fileName: string, file: File): Promise<TechNote>
  removeOfferFile(path: string): Promise<void>
  /** Lien temporaire pour ouvrir un fichier d'offre */
  offerFileUrl(path: string, download?: string): Promise<string>
  // Import des offres par e-mail
  /** Adresse personnelle d'import (créée à la première demande) et adresses autorisées à y transférer */
  inboxAddress(): Promise<InboxAddress>
  setInboxSender(change: { add?: string; remove?: string }): Promise<string[]>
  /** Mails reçus, les plus récents d'abord */
  listInbox(): Promise<InboxItemRow[]>
  /** approve : autoriser l'expéditeur et lire le mail ; retry : relancer ; ignore ; delete : supprimer avec ses pièces jointes */
  inboxAction(id: string, action: 'approve' | 'retry' | 'reprice' | 'ignore' | 'delete'): Promise<void>
  /** Réponses de l'acheteur : crée l'offre, ou relance la lecture des prix si le lot a changé */
  importInboxItem(id: string, answers: InboxAnswers): Promise<{ status: 'imported' | 'to_price'; offer_id?: string; project_id?: string; lot_id?: string }>
  inboxFileUrl(path: string, download?: string): Promise<string>
  // CPRD : calendrier prévisionnel de remise des documents
  /** Feuilles visibles (acheteur du projet ou entreprise invitée), ou une seule */
  listCprd(sheetId?: string): Promise<CprdSheet[]>
  createCprdSheet(input: { project_id: string; company_name: string; company_email?: string; contacts?: string[]; people?: CprdPerson[]; lead_id?: string | null; helpers?: string[]; due_date?: string | null; lot_id?: string | null; lot_code?: string; trigram?: string; visa_weeks?: number; ged_url?: string; parties?: CprdParty[]; rows?: CprdRow[] }): Promise<string>
  updateCprdSheet(id: string, patch: Partial<Pick<CprdSheet, 'company_name' | 'company_email' | 'contacts' | 'people' | 'due_date' | 'weekly' | 'lot_id' | 'lot_code' | 'trigram' | 'visa_weeks' | 'ged_url' | 'parties'> & { lead_id: string | null; helpers: string[] }>): Promise<void>
  deleteCprdSheet(id: string): Promise<void>
  /** Enregistre les lignes ; refusé (cprd_conflict) si quelqu'un a enregistré depuis `version` ; renvoie la nouvelle version */
  saveCprdRows(id: string, rows: CprdRow[], version: number): Promise<number>
  /** Statut ; « draft » par l'équipe (à reprendre) demande un motif, envoyé à l'entreprise */
  setCprdStatus(id: string, status: CprdStatus, reason?: string): Promise<void>
  /** Projets où l'on fait partie de l'équipe CPRD (rattache d'abord les invitations à l'adresse du compte) */
  listCprdProjects(): Promise<CprdProjectInfo[]>
  listCprdTeam(projectId: string): Promise<CprdMember[]>
  inviteCprdMember(projectId: string, email: string, role: 'admin' | 'member'): Promise<string>
  setCprdMemberRole(memberId: string, role: 'admin' | 'member'): Promise<void>
  /** Retire un membre ; ses CPRD passent à `transferTo` */
  removeCprdMember(memberId: string, transferTo: string | null): Promise<void>
  cprdTeamPreview(token: string): Promise<{ project_name: string; email: string; role: 'admin' | 'member'; taken: boolean } | null>
  joinCprdTeam(token: string): Promise<string>
  /** Envoie (invitation ou point) aux entreprises ; certaines peuvent être sautées (envoi récent, sans adresse…) */
  sendCprd(sheetIds: string[], message: string): Promise<{ sent: number; skipped: { id: string; reason: 'forbidden' | 'no_contact' | 'recent' | 'limit' | 'proposed' }[] }>
  cprdMailLog(sheetId: string): Promise<CprdMailLog[]>
  setCprdSettings(projectId: string, weekly: boolean, pausedUntil: string | null): Promise<void>
  /** Codification du projet (types, lots, niveaux) : administrateurs du projet */
  setCprdCodes(projectId: string, codes: CprdCodes): Promise<void>
  /** Liste des lots du projet (codification), partagée par la Consultation et le CPRD ; [] sans codification */
  projectLotList(projectId: string): Promise<CprdCode[]>
  /** Aperçu d'un lien d'invitation, accessible sans compte */
  cprdPreview(token: string): Promise<{ company_name: string; project_name: string } | null>
  /** Rejoint la feuille du lien ; renvoie son identifiant */
  joinCprd(token: string): Promise<string>
  listCprdNotes(sheetId: string): Promise<CprdNote[]>
  addCprdNote(input: { sheetId: string; rowId: string; party: string | null; body: string; images: File[] }): Promise<CprdNote>
  deleteCprdNote(id: string): Promise<void>
  cprdFileUrl(path: string): Promise<string>
  /** PDF d'un indice (copie de consultation) : rangé avec les pièces du CPRD */
  uploadCprdFile(sheetId: string, file: File): Promise<CprdFile>
  // FQR (fiche question réponse)
  /** Projets où l'utilisateur gère des FQR (équipe du projet), avec leur codification */
  fqrProjects(): Promise<FqrProjectInfo[]>
  /** FQR accessibles : d'un projet, une seule, ou toutes (équipe : tout ; destinataire : ses FQR envoyées) */
  listFqr(projectId?: string, itemId?: string): Promise<FqrItem[]>
  /** Nouvelle FQR (brouillon) sur un modèle ; le logo du modèle est copié avec la fiche */
  /** Nouvelle FQR ; init : date de retour, premier indice, logo du projet (pour un modèle sans logo) */
  createFqr(projectId: string, template: FqrTemplate, ref: string, init?: { due_date?: string | null; indice?: string; logo?: string }): Promise<string>
  /** Enregistre (tout en brouillon ; ensuite date de retour, destinataires, copies, code) ; renvoie la nouvelle version */
  saveFqr(id: string, patch: Partial<Pick<FqrItem, 'template' | 'values' | 'subject' | 'indice' | 'recipients' | 'copies' | 'due_date' | 'ref'>>, version: number): Promise<number>
  /** Envoie aux destinataires (ou relance ceux qui n'ont pas répondu) ; renvoie le nombre d'e-mails */
  /** Envoi (brouillon : à la date d'envoi choisie, AAAA-MM-JJ) ou relance */
  sendFqr(id: string, message: string, sentOn?: string | null): Promise<number>
  /** PDF de la fiche, joint aux e-mails d'envoi, de relance et de clôture */
  setFqrPdf(projectId: string, fqrId: string, pdf: Blob): Promise<void>
  /** Réponse dans un bloc ; l'équipe qui reporte une réponse reçue donne by_name (qui a répondu) et received (date) */
  answerFqr(id: string, block: string, value: FqrValue & { received?: string }): Promise<void>
  setFqrStatus(id: string, status: 'closed' | 'open'): Promise<void>
  /** Rouvre une FQR envoyée pour la modifier (cases modifiées datées), ou la refige ; renvoie la version */
  reopenFqr(id: string, open: boolean, notify?: boolean): Promise<number>
  /** Clôturer ; notify : la fiche finale part aux destinataires et aux copies. Renvoie le nombre d'e-mails */
  closeFqr(id: string, notify: boolean): Promise<number>
  newFqrIndice(id: string): Promise<string>
  deleteFqr(id: string): Promise<void>
  setFqrCodes(projectId: string, codes: FqrCodes): Promise<void>
  listFqrTemplates(): Promise<FqrTemplate[]>
  saveFqrTemplate(t: FqrTemplate): Promise<FqrTemplate>
  deleteFqrTemplate(id: string): Promise<void>
  /** Image d'une FQR (question ou réponse) : renvoie son chemin */
  uploadFqrImage(projectId: string, fqrId: string, file: Blob): Promise<string>
  /** Pièce jointe (PDF, plan, image) d'une FQR, 15 Mo au plus */
  uploadFqrFile(projectId: string, fqrId: string, file: File): Promise<FqrFile>
  /** Logo d'un modèle */
  uploadFqrLogo(file: Blob): Promise<string>
  /** Logo des fiches d'un projet (lisible par l'équipe du projet) */
  uploadFqrProjectLogo(projectId: string, file: Blob): Promise<string>
  /** Copie d'un logo dans le dossier d'une FQR (lisible par ses destinataires) */
  copyFqrLogo(projectId: string, fqrId: string, src: string): Promise<string>
  fqrFileUrl(path: string): Promise<string>
  /** Avant connexion (lien de l'e-mail) : projet et n° */
  fqrPreview(id: string): Promise<{ project_name: string; number: number } | null>
  // Évaluation interne
  upsertReview(row: ReviewRow): Promise<void>
  addComment(row: Omit<CommentRow, 'id' | 'created_at' | 'author_id'>): Promise<CommentRow>
  deleteComment(id: string): Promise<void>
}

/** Message d'erreur lisible pour l'utilisateur */
export function errorMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e)
  if (/sso_busy/.test(raw)) return 'Trop de demandes en ce moment. Réessayez dans une heure ou écrivez à contact@paceapp.fr.'
  if (/sso_email/.test(raw)) return 'Cette adresse e-mail ne semble pas valide.'
  if (/sso_company|sso_contact/.test(raw)) return 'Indiquez le nom de l’entreprise et celui du contact.'
  if (/ai_not_configured/.test(raw)) return 'L’import par IA n’est pas encore activé sur Batimatch.'
  if (/stripe_not_configured|stripe_failed/.test(raw)) return 'Le paiement n’est pas disponible pour le moment. Réessayez plus tard.'
  if (/already_pro/.test(raw)) return 'Votre abonnement Batimatch Pro est déjà actif.'
  if (/ai_paywall/.test(raw)) return 'Vos 2 essais gratuits de l’IA sont utilisés. Passez à Batimatch Pro pour continuer.'
  if (/ai_quota/.test(raw)) return 'Limite atteinte : 15 imports par IA par 24 heures. Réessayez demain, ou collez le DPGF depuis Excel.'
  if (/ai_too_big/.test(raw)) return 'Ce fichier est trop volumineux pour l’import par IA (7 Mo ou environ 100 pages au maximum). Découpez-le par lot.'
  if (/ai_format/.test(raw)) return 'Format non pris en charge : déposez un PDF, un Excel (.xlsx, .xls) ou un CSV.'
  if (/ai_unreadable/.test(raw)) return 'Ce fichier n’a pas pu être lu. Vérifiez qu’il s’ouvre bien et qu’il n’est pas protégé par mot de passe.'
  if (/ai_no_dpgf/.test(raw)) return 'Aucune ligne de DPGF trouvée dans ce document.'
  if (/ai_timeout/.test(raw)) return 'Le document est trop long à lire : découpez-le par lot et réessayez.'
  if (/ai_busy/.test(raw)) return 'Le service d’IA est très sollicité : réessayez dans une minute.'
  if (/ai_forbidden|ai_auth/.test(raw)) return 'Action réservée à l’acheteur du projet.'
  if (/ai_failed|ai_request/.test(raw)) return 'L’import par IA a échoué. Réessayez, ou collez le DPGF depuis Excel.'
  if (/fqr_conflict/.test(raw)) return 'Cette FQR vient d’être modifiée par quelqu’un d’autre : rechargez-la pour reprendre la dernière version.'
  if (/fqr_forbidden/.test(raw)) return 'Vous n’avez pas accès à cette action sur cette FQR.'
  if (/fqr_no_recipient/.test(raw)) return 'Ajoutez au moins un destinataire avant d’envoyer la FQR.'
  if (/fqr_recent/.test(raw)) return 'Relance déjà envoyée il y a moins d’une heure.'
  if (/fqr_closed/.test(raw)) return 'Cette FQR est clôturée : rouvrez-la pour y répondre.'
  if (/fqr_old/.test(raw)) return 'Cet indice a été remplacé : ouvrez le dernier indice de la FQR.'
  if (/fqr_templates/.test(raw)) return '30 modèles au plus par compte.'
  if (/fqr_missing/.test(raw)) return 'Cette FQR n’existe plus.'
  if (/fqr_file_size/.test(raw)) return 'Fichier trop lourd : 15 Mo au plus.'
  if (/fqr_status/.test(raw)) return 'Cette action n’est plus possible sur cette FQR : rechargez la page.'
  if (/fqr_too_big|fqr_template/.test(raw)) return 'Cette FQR est trop lourde pour être enregistrée.'
  if (/cprd_conflict/.test(raw)) return 'Ce CPRD vient d’être modifié par quelqu’un d’autre : rechargez-le pour reprendre la dernière version.'
  if (/cprd_link/.test(raw)) return 'Ce lien d’invitation n’est plus valable : demandez-en un nouveau à l’entreprise générale.'
  if (/cprd_forbidden/.test(raw)) return 'Vous n’avez pas accès à cette action sur ce CPRD.'
  if (/cprd_too_big|cprd_rows/.test(raw)) return 'Ce CPRD est trop gros pour être enregistré (2 000 lignes au plus).'
  if (/cprd_missing/.test(raw)) return 'Ce CPRD n’existe plus.'
  if (/cprd_reason/.test(raw)) return 'Indiquez à l’entreprise ce qu’elle doit reprendre.'
  if (/cprd_team_email:([^"\s]+)/.test(raw)) return `Cette invitation est pour ${raw.match(/cprd_team_email:([^"\s]+)/)![1]} : connectez-vous avec cette adresse.`
  if (/cprd_self/.test(raw)) return 'Vous faites déjà partie de l’équipe.'
  if (/cprd_owner/.test(raw)) return 'Le créateur du projet reste administrateur.'
  if (/cprd_email/.test(raw)) return 'Adresse e-mail invalide.'
  if (/cprd_limit/.test(raw)) return 'Trop d’invitations en une heure : réessayez plus tard.'
  if (/cprd_lead/.test(raw)) return 'Ce responsable ne fait pas partie de l’équipe du projet.'
  if (/cprd_helpers/.test(raw)) return 'Pas plus de 20 responsables par entreprise.'
  if (/cprd_contacts/.test(raw)) return '10 contacts au plus par entreprise.'
  if (/cprd_readonly/.test(raw)) return 'Accès en lecture seule : demandez à l’entreprise générale le droit de modifier ce CPRD.'
  if (/cprd_recent/.test(raw)) return 'Invitation déjà envoyée il y a moins de 10 minutes.'
  if (/inbox_auth/.test(raw)) return 'Reconnectez-vous pour continuer.'
  if (/inbox_email/.test(raw)) return 'Cette adresse e-mail ne semble pas valide.'
  if (/inbox_no_lot/.test(raw)) return 'Choisissez le projet et le lot de cette offre.'
  if (/inbox_lot_missing/.test(raw)) return 'Ce lot n’existe plus ou n’est pas à vous.'
  if (/inbox_not_priced/.test(raw)) return 'Les prix de ce lot ne sont pas encore lus : réessayez dans un instant.'
  if (/inbox_state/.test(raw)) return 'Ce mail a changé d’état entre-temps : la liste a été mise à jour.'
  if (/inbox_missing/.test(raw)) return 'Ce mail n’existe plus.'
  if (/inbox_failed|inbox_request/.test(raw)) return 'L’opération a échoué. Réessayez dans un instant.'
  if (/invite_email/.test(raw)) return 'Cette adresse e-mail n’est pas valide.'
  if (/invite_no_lot/.test(raw)) return 'Choisissez au moins un lot.'
  if (/invite_self/.test(raw)) return 'C’est votre propre adresse : invitez celle de l’entreprise.'
  if (/invite_limit/.test(raw)) return 'Trop d’invitations en une heure : réessayez un peu plus tard.'
  if (/invite_forbidden/.test(raw)) return 'Action réservée à l’acheteur du projet.'
  if (/project_locked/.test(raw)) return 'Ce projet est verrouillé : déverrouillez-le depuis la page du projet pour le modifier.'
  if (/lock_reset_recent/.test(raw)) return 'Un code vous a déjà été envoyé par e-mail il y a moins de 2 minutes : utilisez-le, ou réessayez dans un instant.'
  if (/lock_code_required/.test(raw)) return 'Choisissez un code d’au moins 4 caractères.'
  if (/lock_missing/.test(raw)) return 'Ce projet n’a pas encore de code de verrouillage.'
  if (/lock_forbidden|copy_forbidden/.test(raw)) return 'Action réservée à l’acheteur du projet.'
  if (/reminder_recent/.test(raw)) return 'Cette entreprise a déjà été relancée il y a moins de 24 heures.'
  if (/reminder_closed/.test(raw)) return 'Ce lot n’accepte plus d’offres (non publié, suspendu ou date de remise dépassée) : repoussez la date avant de relancer.'
  if (/reminder_answered/.test(raw)) return 'Cette entreprise a déjà envoyé son offre.'
  if (/reminder_no_access|reminder_forbidden/.test(raw)) return 'Relance impossible : l’entreprise n’est pas acceptée sur ce lot.'
  if (/example_buyer_only/.test(raw)) return 'Le projet exemple est réservé aux comptes acheteurs.'
  if (/example_missing/.test(raw)) return 'Le projet exemple n’est pas encore installé : exécutez supabase/example.sql dans l’éditeur SQL de Supabase.'
  if (/invite_company|project_invitations|copy_project|lock_project|unlock_project|locked_at|remind_company|lot_reminders|open_example_project|is_example|lot_access|notifications|sso_requests|sso_messages|request_sso|tech_note|offer-files|Bucket not found|project_lot_catalog|column .*status.* does not exist|schema cache/i.test(raw)) return 'La base de données doit être mise à jour : relancez supabase/schema.sql dans l’éditeur SQL de Supabase.'
  if (/signups not allowed/i.test(raw)) return 'Aucun compte avec cet email. Créez un compte.'
  if (/token has expired|otp_expired|invalid.*otp|otp.*invalid/i.test(raw)) return 'Code incorrect ou expiré. Vérifiez-le ou demandez-en un nouveau.'
  if (/security purposes/i.test(raw)) return 'Patientez une minute avant de redemander un code.'
  if (/invalid login credentials/i.test(raw)) return 'Email ou mot de passe incorrect.'
  if (/email not confirmed/i.test(raw)) return 'Confirmez d’abord votre adresse : un lien vous a été envoyé par email.'
  if (/user already registered/i.test(raw)) return 'Un compte existe déjà avec cet email. Connectez-vous.'
  if (/password should be at least/i.test(raw)) return 'Le mot de passe doit contenir au moins 6 caractères.'
  if (/rate limit/i.test(raw)) return 'Trop de tentatives. Réessayez dans quelques minutes.'
  if (/row-level security|violates row-level/i.test(raw)) return 'Action refusée : la date de rendu est peut-être dépassée, ou vous n’avez pas les droits.'
  if (/failed to fetch|network/i.test(raw)) return 'Connexion impossible. Vérifiez votre réseau.'
  return raw
}

/** Profil › Connecter Claude */
export interface McpStatus {
  /** Connecteur ouvert à ce compte (administrateur pour l'instant) */
  allowed: boolean
  read_only: boolean
  last_used: string | null
  drafts_today: number
  sends_today: number
  recent: { at: string; tool: string; status: string; write: boolean; fqr: { id: string; number: number; indice: string } | null }[]
}

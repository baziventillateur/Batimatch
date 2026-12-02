#!/usr/bin/env python3
"""Génère les pages légales statiques de Batimatch dans public/ (conditions, confidentialité, mentions légales, 404).
   Lancer : python3 scripts/pages_legales.py"""
import pathlib

RACINE = pathlib.Path(__file__).resolve().parent.parent / 'public'
SITE = 'https://batimatch.paceapp.fr/'
MAJ = '3 décembre 2026'
EDITEUR = 'la SASU AOS (en cours d’immatriculation), 25 rue de Ponthieu, 75008 Paris, société à laquelle la marque PaceApp est rattachée'

CSS = """
:root{--ink:#1b2a3a;--ink2:#46586a;--ink3:#75838f;--line:#d3dbe3;--paper:#f3f5f8;--sheet:#fff;--plan:#2a5c8f;--marker:#f8e04e}
@media (prefers-color-scheme:dark){:root{--ink:#e7edf3;--ink2:#b1bdc9;--ink3:#8593a1;--line:#2b3948;--paper:#0e151e;--sheet:#16202c;--plan:#74abe4}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font:400 16px/1.6 Barlow,'Segoe UI',system-ui,-apple-system,Roboto,sans-serif;color:var(--ink);background:var(--paper);
background-image:linear-gradient(rgb(42 92 143/.045) 1px,transparent 1px),linear-gradient(90deg,rgb(42 92 143/.045) 1px,transparent 1px);background-size:28px 28px}
a{color:var(--plan)}
.haut{position:sticky;top:0;background:var(--sheet);border-bottom:1px solid var(--line);z-index:2}
.haut-in{max-width:820px;margin:0 auto;padding:10px 18px;display:flex;align-items:center;justify-content:space-between;gap:12px}
.marque{display:flex;align-items:center;gap:9px;font-weight:700;font-size:1.3rem;color:var(--ink);text-decoration:none;font-stretch:condensed}
.ouvrir{font-size:.875rem;font-weight:600;text-decoration:none;background:var(--plan);color:#fff;padding:7px 12px;border-radius:6px}
nav.onglets{max-width:820px;margin:0 auto;padding:0 18px;display:flex;gap:18px;overflow-x:auto;font-size:.875rem}
nav.onglets a{padding:8px 0;color:var(--ink2);text-decoration:none;white-space:nowrap;border-bottom:3px solid transparent}
nav.onglets a[aria-current]{color:var(--ink);font-weight:600;border-color:var(--marker)}
main{max-width:820px;margin:26px auto;padding:26px 22px;background:var(--sheet);border:1px solid var(--line);border-radius:12px;box-shadow:0 22px 40px -22px rgb(27 42 58/.25)}
h1{font-size:2rem;line-height:1.1;margin:0;font-stretch:condensed}
h2{font-size:1.2rem;margin:1.9em 0 .4em;font-stretch:condensed}
p,li{color:var(--ink2);max-width:68ch}.maj{color:var(--ink3);font-size:.875rem;margin:.3em 0 0}
.resume{margin-top:18px;padding:14px 16px;border-left:4px solid var(--marker);background:var(--paper);border-radius:0 8px 8px 0}
.resume ul{margin:.3em 0 0;padding-left:1.1em}
table{border-collapse:collapse;width:100%;font-size:.9rem;margin:.6em 0}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);vertical-align:top;color:var(--ink2)}th{color:var(--ink)}
footer{max-width:820px;margin:0 auto 30px;padding:0 18px;display:flex;flex-wrap:wrap;gap:6px 18px;font-size:.84rem;color:var(--ink3)}footer a{color:var(--ink2)}
.c404{text-align:center}.c404 .n{font-size:5rem;font-weight:700;line-height:1;font-stretch:condensed}.c404 .n span{background:var(--marker);color:#1b2a3a;padding:0 .12em;border-radius:4px}
"""

LOGO = '<svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="6" fill="#1b2a3a"/><rect x="6" y="19" width="5" height="7" fill="#fff"/><rect x="13.5" y="13" width="5" height="13" fill="#fff"/><rect x="21" y="8" width="5" height="18" fill="#F8E04E"/></svg>'

PAGES = [('conditions', 'Conditions générales'), ('confidentialite', 'Confidentialité'), ('mentions-legales', 'Mentions légales')]
TITRE = {'conditions': 'Conditions générales d’utilisation et de vente · Batimatch', 'confidentialite': 'Politique de confidentialité · Batimatch', 'mentions-legales': 'Mentions légales · Batimatch'}
DESC = {
    'conditions': 'Conditions d’utilisation de Batimatch et conditions de vente de l’abonnement Batimatch Pro : prix, paiement, résiliation.',
    'confidentialite': 'Quelles données Batimatch collecte, pourquoi, où elles sont hébergées et comment exercer vos droits.',
    'mentions-legales': 'Éditeur, hébergeurs et contact de Batimatch, application de la marque PaceApp.',
}

CONTENU = {}
CONTENU['conditions'] = f"""
<h1>Conditions générales d’utilisation et de vente</h1>
<p class="maj">Dernière mise à jour : {MAJ}</p>
<div class="resume"><p><b>L’essentiel</b></p><ul>
<li>Batimatch sert à consulter des entreprises du bâtiment et à comparer leurs offres. Répondre à une consultation est gratuit.</li>
<li>Les projets, les lots, les offres et le comparatif sont gratuits. Batimatch Pro débloque l’import de DPGF par IA au-delà de 2 essais.</li>
<li>Batimatch Pro : 49 € TTC par mois ou 490 € TTC par an, sans engagement au-delà de la période payée.</li>
<li>Batimatch est un outil d’aide : le choix d’une entreprise et le contrat qui suit restent entre l’acheteur et l’entreprise.</li>
</ul></div>

<h2>1. Objet</h2>
<p>Les présentes conditions encadrent l’utilisation de Batimatch, accessible à l’adresse batimatch.paceapp.fr, et la souscription de l’abonnement Batimatch Pro. Batimatch est édité par {EDITEUR}. Créer un compte vaut acceptation de ces conditions.</p>

<h2>2. Le service</h2>
<p>Batimatch s’adresse aux professionnels du bâtiment. Il propose deux modes, accessibles depuis un même compte :</p>
<ul>
<li><b>Consultation</b> : créer des projets et des lots, préparer une DPGF, inviter des entreprises, recevoir leurs offres, les comparer et documenter une décision.</li>
<li><b>Chiffrage</b> : répondre aux consultations auxquelles on est invité, en saisissant ses prix, ses quantités, ses variantes et ses pièces.</li>
</ul>

<h2>3. Compte</h2>
<p>Le compte est créé avec une adresse e-mail et un mot de passe. Vous êtes responsable de la confidentialité de vos identifiants et de l’exactitude des informations que vous saisissez. Un compte par adresse e-mail.</p>

<h2>4. Vos contenus</h2>
<p>Les DPGF, prix, offres, fichiers et commentaires que vous déposez restent les vôtres. Vous nous autorisez à les héberger et à les afficher aux seules personnes prévues par le service : une offre est visible de l’entreprise qui l’a déposée et de l’acheteur du lot ; les prix budget de l’acheteur ne sont jamais transmis aux entreprises. Vous garantissez avoir le droit de déposer ces contenus.</p>

<h2>5. Rôle de Batimatch</h2>
<p>Batimatch est un outil de préparation et de comparaison. L’éditeur n’est partie à aucune consultation, n’évalue pas les entreprises et ne garantit ni l’exactitude des prix saisis ni la conclusion d’un marché. Les calculs (écarts, médianes, remises à niveau, classement) sont des aides à la décision : il vous appartient de les vérifier avant de vous engager.</p>

<h2>6. Import par IA</h2>
<p>L’import de DPGF par IA lit un fichier PDF ou Excel et en propose une transcription. Le résultat peut comporter des erreurs : il vous est présenté pour relecture avant d’être enregistré, et vous en restez responsable. Le fichier est transmis à notre prestataire d’IA pour cette seule lecture.</p>

<h2>7. Offre gratuite et Batimatch Pro</h2>
<p>L’usage de Batimatch est gratuit, y compris 2 imports de DPGF par IA par compte. Au-delà, l’import par IA nécessite l’abonnement Batimatch Pro :</p>
<ul><li>mensuel : 49 € TTC par mois ;</li><li>annuel : 490 € TTC par an.</li></ul>
<p>Les prix sont indiqués toutes taxes comprises. Ils peuvent évoluer ; un nouveau prix ne s’applique qu’aux souscriptions et aux renouvellements postérieurs à son annonce.</p>

<h2>8. Paiement</h2>
<p>Le paiement se fait par carte bancaire sur une page sécurisée de notre prestataire Stripe. Batimatch ne voit ni ne conserve votre numéro de carte. L’abonnement démarre dès la confirmation du paiement.</p>

<h2>9. Durée, renouvellement, résiliation</h2>
<p>L’abonnement est conclu pour un mois ou un an selon la formule choisie et se renouvelle automatiquement pour la même durée. Vous pouvez le résilier à tout moment en écrivant à <a href="mailto:contact@paceapp.fr">contact@paceapp.fr</a> depuis l’adresse du compte : la résiliation est enregistrée sous 2 jours ouvrés et prend effet à la fin de la période déjà payée, sans remboursement au prorata. Vos projets et vos offres restent accessibles après la résiliation.</p>

<h2>10. Rétractation</h2>
<p>Batimatch Pro est destiné à un usage professionnel. Si vous souscrivez en tant que consommateur, vous disposez d’un délai de rétractation de 14 jours ; en demandant l’accès immédiat au service, vous acceptez qu’en cas de rétractation un montant proportionnel au service déjà fourni reste dû.</p>

<h2>11. Usages interdits</h2>
<p>Il est interdit de tenter d’accéder aux données d’un autre compte, de déposer des contenus illicites, d’extraire massivement les données du service, d’en perturber le fonctionnement ou de l’utiliser pour fausser une mise en concurrence. Un compte qui enfreint ces règles peut être suspendu.</p>

<h2>12. Disponibilité et responsabilité</h2>
<p>Nous faisons le nécessaire pour que Batimatch soit disponible et que vos données soient sauvegardées, sans pouvoir garantir une disponibilité sans interruption. La responsabilité de l’éditeur est limitée aux dommages directs et, pour les abonnés, au montant payé sur les 12 derniers mois. Elle ne couvre pas les décisions d’attribution prises à partir de l’outil.</p>

<h2>13. Fin du compte</h2>
<p>Vous pouvez demander la suppression de votre compte à tout moment par e-mail. Vos données sont alors supprimées dans les conditions décrites dans la <a href="../confidentialite/">politique de confidentialité</a>.</p>

<h2>14. Modification des conditions</h2>
<p>Ces conditions peuvent évoluer. En cas de changement important, les comptes sont prévenus par e-mail ou dans l’application avant son entrée en vigueur.</p>

<h2>15. Droit applicable</h2>
<p>Les présentes conditions sont soumises au droit français. À défaut d’accord amiable, les tribunaux de Paris sont compétents, sous réserve des règles protectrices applicables aux consommateurs.</p>
"""

CONTENU['confidentialite'] = f"""
<h1>Politique de confidentialité</h1>
<p class="maj">Dernière mise à jour : {MAJ}</p>
<div class="resume"><p><b>L’essentiel</b></p><ul>
<li>Nous collectons ce qu’il faut pour faire fonctionner vos consultations, rien de plus.</li>
<li>Vos prix budget ne sont jamais montrés aux entreprises. Une offre n’est vue que par son auteur et par l’acheteur du lot.</li>
<li>Aucune publicité, aucun cookie publicitaire, aucune revente de données.</li>
<li>Les données sont hébergées dans l’Union européenne (Irlande).</li>
</ul></div>

<h2>1. Qui est responsable ?</h2>
<p>Batimatch est une application de la marque PaceApp, éditée par {EDITEUR}. La SASU AOS est responsable du traitement de vos données. Contact : <a href="mailto:contact@paceapp.fr">contact@paceapp.fr</a>.</p>

<h2>2. Données collectées</h2>
<table><tr><th>Donnée</th><th>À quoi elle sert</th></tr>
<tr><td>Adresse e-mail, mot de passe (chiffré)</td><td>Créer le compte, vous connecter, vous envoyer les messages du service</td></tr>
<tr><td>Nom de l’entreprise, et si vous les ajoutez : prénom, nom, téléphone, logo</td><td>Vous identifier auprès des acheteurs ou des entreprises d’un projet</td></tr>
<tr><td>Projets, lots, DPGF, prix budget, offres, variantes, pièces jointes, commentaires</td><td>Le service lui-même : consulter, répondre, comparer</td></tr>
<tr><td>Adresses e-mail des entreprises que vous invitez</td><td>Leur envoyer l’invitation et les relances que vous déclenchez</td></tr>
<tr><td>État de l’abonnement (formule, dates, identifiants Stripe)</td><td>Savoir si Batimatch Pro est actif. Aucune donnée de carte n’est stockée chez nous</td></tr>
<tr><td>Nombre d’imports par IA</td><td>Appliquer les essais gratuits et la limite quotidienne</td></tr>
<tr><td>Compteur de visites anonyme</td><td>Savoir combien de personnes ouvrent la page d’accueil (voir point 6)</td></tr></table>
<p>Base légale : l’exécution du contrat qui vous lie à Batimatch, et notre intérêt légitime pour la sécurité du service et la mesure d’audience anonyme.</p>

<h2>3. Qui voit quoi ?</h2>
<ul>
<li>L’acheteur d’un projet voit les entreprises qui l’ont rejoint (entreprise, contact, logo) et les offres qu’elles ont envoyées.</li>
<li>Une entreprise voit le projet, les lots auxquels elle a accès et sa propre offre. Elle ne voit ni les autres offres, ni les prix budget, ni les commentaires internes de l’acheteur.</li>
<li>Avant connexion, le lien d’invitation d’un projet affiche son nom, l’entreprise de l’acheteur et son logo.</li>
</ul>

<h2>4. Prestataires</h2>
<table><tr><th>Prestataire</th><th>Rôle</th><th>Lieu</th></tr>
<tr><td>Supabase</td><td>Base de données, comptes, stockage des fichiers</td><td>Union européenne (Irlande)</td></tr>
<tr><td>GitHub Pages</td><td>Hébergement des pages de l’application</td><td>États-Unis</td></tr>
<tr><td>Resend</td><td>Envoi des e-mails du service</td><td>Union européenne / États-Unis</td></tr>
<tr><td>Stripe</td><td>Paiement de l’abonnement</td><td>Union européenne / États-Unis</td></tr>
<tr><td>Anthropic</td><td>Lecture du fichier lors d’un import de DPGF par IA</td><td>États-Unis</td></tr></table>
<p>Les transferts hors de l’Union européenne sont encadrés par les clauses contractuelles types de la Commission européenne ou un mécanisme équivalent. Lors d’un import par IA, seul le fichier déposé est transmis ; Batimatch ne le conserve pas.</p>

<h2>5. Durée de conservation</h2>
<p>Vos données sont conservées tant que votre compte existe. À la suppression du compte, elles sont effacées sous 30 jours ; les offres déjà envoyées à un acheteur restent dans son projet, car elles font partie de son dossier de consultation. Les pièces comptables liées à un abonnement sont conservées 10 ans.</p>

<h2>6. Cookies et mesure d’audience</h2>
<p>Batimatch n’utilise aucun cookie publicitaire ni traceur tiers. Le navigateur garde seulement ce qui fait fonctionner l’application : votre session, le thème clair ou sombre, le mode choisi. La mesure d’audience est faite par nos soins, sans cookie : chaque ouverture de la page d’accueil enregistre une ligne anonyme (date, site de provenance, mobile ou ordinateur, application installée ou non), sans adresse IP ni identifiant. C’est pourquoi aucun bandeau de consentement n’est affiché.</p>

<h2>7. Sécurité</h2>
<p>Les échanges sont chiffrés (HTTPS). Les droits d’accès sont appliqués dans la base de données elle-même, ligne par ligne : chaque compte ne peut lire que ce qui le concerne. Les mots de passe ne sont jamais stockés en clair.</p>

<h2>8. Vos droits</h2>
<p>Vous pouvez demander l’accès à vos données, leur rectification, leur effacement, leur portabilité, la limitation ou l’opposition à un traitement en écrivant à <a href="mailto:contact@paceapp.fr">contact@paceapp.fr</a>. Nous répondons sous un mois. Vous pouvez aussi saisir la CNIL (cnil.fr).</p>
"""

CONTENU['mentions-legales'] = f"""
<h1>Mentions légales</h1>
<p class="maj">Dernière mise à jour : {MAJ}</p>

<h2>Éditeur</h2>
<p>Batimatch (batimatch.paceapp.fr) est une application de la marque PaceApp, éditée par {EDITEUR}.<br>
E-mail : <a href="mailto:contact@paceapp.fr">contact@paceapp.fr</a><br>
Directeur de la publication : Samy Kapris</p>

<h2>Hébergement</h2>
<p>Pages de l’application : GitHub Pages, GitHub Inc., 88 Colin P. Kelly Jr. Street, San Francisco, CA 94107, États-Unis.<br>
Base de données, comptes et fichiers : Supabase Inc., 970 Toa Payoh North #07-04, Singapour 318992, sur des serveurs situés en Irlande (Union européenne).</p>

<h2>Propriété intellectuelle</h2>
<p>Le nom Batimatch, le logo, l’interface et le code de l’application appartiennent à l’éditeur. Les contenus déposés par les utilisateurs (DPGF, offres, logos) restent la propriété de leurs auteurs.</p>

<h2>Données personnelles et cookies</h2>
<p>Voir la <a href="../confidentialite/">politique de confidentialité</a>. Batimatch n’utilise aucun cookie publicitaire.</p>

<h2>Conditions</h2>
<p>L’utilisation du service et l’abonnement Batimatch Pro sont encadrés par les <a href="../conditions/">conditions générales</a>.</p>
"""

GARDE_HTTPS = "<script>if(location.protocol==='http:'&&!/^(localhost|127\\.|192\\.168\\.)/.test(location.hostname))location.replace('https:'+location.href.slice(5))</script>"


def gabarit(titre, desc, corps, onglets='', chemin='', racine='../', index=True):
    return f"""<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
{GARDE_HTTPS}
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#1B2A3A">
<title>{titre}</title>
<meta name="description" content="{desc}">
{'<link rel="canonical" href="' + SITE + chemin + '">' if index else '<meta name="robots" content="noindex">'}
<meta property="og:title" content="{titre}">
<meta property="og:description" content="{desc}">
<meta property="og:image" content="{SITE}partage.jpg">
<link rel="icon" href="{racine}favicon.svg" type="image/svg+xml">
<style>{CSS}</style>
</head>
<body>
<header class="haut">
  <div class="haut-in">
    <a class="marque" href="{racine}">{LOGO}Batimatch</a>
    <a class="ouvrir" href="{racine}">Ouvrir Batimatch</a>
  </div>
{onglets}</header>
<main>
{corps}
</main>
<footer>
  <span>Batimatch by PaceApp</span>
  <a href="{racine}conditions/">Conditions générales</a>
  <a href="{racine}confidentialite/">Confidentialité</a>
  <a href="{racine}mentions-legales/">Mentions légales</a>
  <a href="mailto:contact@paceapp.fr">contact@paceapp.fr</a>
</footer>
</body>
</html>
"""


if __name__ == '__main__':
    for cle, _ in PAGES:
        onglets = '  <nav class="onglets" aria-label="Pages légales">\n' + '\n'.join(
            f'    <a href="../{c}/"{" aria-current=\"page\"" if c == cle else ""}>{t}</a>' for c, t in PAGES) + '\n  </nav>\n'
        (RACINE / cle).mkdir(parents=True, exist_ok=True)
        (RACINE / cle / 'index.html').write_text(gabarit(TITRE[cle], DESC[cle], CONTENU[cle], onglets, cle + '/'), encoding='utf-8')
    # Page 404 : liens absolus, car elle est servie pour n'importe quelle adresse inconnue
    corps = '<div class="c404"><p class="n">4<span>0</span>4</p><h1>Cette page n’existe pas</h1><p style="margin:10px auto 18px">Le lien est peut-être incomplet. Si vous avez reçu une invitation, ouvrez-la depuis l’e-mail d’origine.</p><p><a class="ouvrir" href="/">Revenir à Batimatch</a></p></div>'
    (RACINE / '404.html').write_text(gabarit('Page introuvable · Batimatch', 'Cette page n’existe pas.', corps, racine='/', index=False), encoding='utf-8')
    (RACINE / 'robots.txt').write_text(f'User-agent: *\nAllow: /\n\nSitemap: {SITE}sitemap.xml\n')
    urls = [''] + [c + '/' for c, _ in PAGES]
    (RACINE / 'sitemap.xml').write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + ''.join(
        f'  <url><loc>{SITE}{u}</loc></url>\n' for u in urls) + '</urlset>\n')
    print('pages écrites')

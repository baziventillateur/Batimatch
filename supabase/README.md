# Installer la base Supabase de Batimatch

À faire une seule fois, dans le projet Supabase `batimatch`.

## 1. Créer les tables et les règles d'accès

1. Ouvrez **SQL Editor → New query**.
2. Copiez tout le contenu de [`schema.sql`](./schema.sql), collez-le, puis cliquez sur **Run**.
3. Le message « Success. No rows returned » confirme l'installation.

Le script peut être relancé sans risque après une mise à jour : il ne supprime aucune donnée.

Ensuite, même chose avec [`example.sql`](./example.sql) : il installe le **projet exemple** (17 entreprises fictives
aux comptes bloqués, et le modèle que chaque acheteur copie avec le bouton « Projet exemple »). Ce fichier est généré
depuis `src/lib/example.ts` : pour modifier l'exemple, changez ce fichier, lancez `npx vitest run -u`, puis relancez
`example.sql`. Les exemples déjà ouverts ne changent pas ; « Repartir de zéro » donne la nouvelle version.

## 2. Régler l'authentification

**Authentication → URL Configuration**

- *Site URL* : `https://baziventillateur.github.io/Batimatch/`
- *Redirect URLs* : ajoutez la même adresse (et `http://localhost:5173/` pour le développement).

**Authentication → Sign In / Providers → Email**

- Pour tester rapidement, désactivez **Confirm email** : les comptes sont utilisables tout de suite.
- En production, réactivez-le et configurez un service d'envoi d'emails (SMTP) : le service intégré de
  Supabase n'envoie que quelques emails par heure.

## 3. Import des offres par e-mail (fonction `offer-inbox`)

Chaque acheteur a une adresse personnelle `offres-<jeton>@ontooznala.resend.app` (page « Offres reçues »).
Il y transfère le mail d'une entreprise ; Resend prévient la fonction, qui relit le mail avec la clé du
serveur, range les pièces jointes, fait lire l'offre par l'IA puis crée l'offre ou pose ses questions.

- **Resend → Webhooks** : un webhook `email.received` vers `…/functions/v1/offer-inbox`.
- **Secret `RESEND_INBOUND_KEY`** : une clé Resend **Full access** (la clé d'envoi ne peut pas lire les
  mails reçus). Sans elle, les mails arrivent en « Échec » et se relancent une fois la clé posée.
- `ANTHROPIC_API_KEY` : la même clé que pour l'import de DPGF.
- Facultatif : `INBOX_DOMAIN` pour une adresse sur un domaine à vous (MX vers Resend).

## Ce que garantissent les règles (RLS)

- Une entreprise ne voit un projet qu'après avoir saisi son code d'accès.
- Elle ne voit ni le budget, ni les offres des autres entreprises, ni les notes et commentaires internes.
- Son brouillon reste invisible de l'acheteur jusqu'à l'envoi ; elle peut modifier son offre jusqu'à la
  date de rendu (heure de Paris), puis l'offre est verrouillée.
- L'acheteur ne peut pas modifier une offre déposée par une entreprise ; il peut saisir des offres reçues
  par mail (offres « manuelles »).
- Chaque utilisateur ne peut déposer de logo que dans son propre dossier.
- Les demandes de connexion SSO sont déposées par la seule fonction `request_sso()` (une par adresse et par jour) ;
  elles ne sont lues et traitées que par le compte administrateur.

Ces règles sont vérifiées par `supabase/test/rls.test.mjs` (`npm test`), sur un Postgres local qui simule
Supabase.

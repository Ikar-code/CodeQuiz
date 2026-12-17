# CodeQuiz

Tu envoies ton projet en `.zip`, l'IA (Gemini ou Groq) lit le code et te pose des questions techniques (QCM + questions ouvertes) pour vérifier que tu comprends vraiment ce que tu as écrit. Les réponses ouvertes sont corrigées par l'IA avec un score /10 et une explication.

## Spécialité (BTS SIO)

Sur la page d'accueil, le menu **Spécialité** oriente les questions : SLAM (développement), SISR (systèmes et réseaux), tronc commun BTS SIO, ou Général (sans orientation). Les questions sont alors posées comme un jury d'oral de BTS SIO (niveau bac+2, « pourquoi ce choix ? », sécurité, RGPD, déploiement…), et la correction des réponses ouvertes juge aussi la façon de s'exprimer à l'oral. Les textes sont dans `lib/prompts.js` (`SPECIALTY_TEXT`) ; la valeur par défaut est dans `app/page.js` (`specialty: "slam"`).

## Déployer (GitHub + Vercel, sans environnement local)

1. Crée un repo GitHub et ajoute tous les fichiers de ce dossier (garde l'arborescence : `app/`, `lib/`, etc.).
2. Sur Vercel : **Add New → Project**, importe le repo (framework détecté : Next.js).
3. Dans **Settings → Environment Variables**, ajoute au moins une clé :
   - `GEMINI_API_KEY` → https://aistudio.google.com/apikey
   - `GROQ_API_KEY` → https://console.groq.com/keys
4. Déploie. Si tu ajoutes les deux clés, l'app bascule automatiquement sur l'autre IA en cas d'erreur ou de quota.

## Comptes et historique des scores (Supabase)

Chaque personne crée un compte (e-mail + mot de passe) et retrouve ses propres scores. Les routes `/api` refusent les visiteurs non connectés, ce qui protège tes clés Gemini et Groq. **Sans les variables Supabase ci-dessous, le site marche comme avant, sans compte.**

1. Sur https://supabase.com, crée un projet (ou réutilise le tien).
2. **SQL Editor → New query** : colle le contenu de `supabase/schema.sql` et clique sur **Run** (crée la table `quiz_sessions` avec une sécurité qui limite chacun à ses propres lignes).
3. **Authentication → Sign In / Providers → Email** : désactive **Confirm email**, sinon chaque nouveau compte doit cliquer sur un mail de confirmation, et le service d'envoi gratuit de Supabase est très limité. (Si tu le laisses activé, l'inscription marche aussi : la personne confirme son adresse puis se connecte.)
4. **Project Settings → API** : copie l'**URL** du projet et la clé **anon / publishable**.
5. Dans Vercel (**Settings → Environment Variables**), ajoute :
   - `NEXT_PUBLIC_SUPABASE_URL` = l'URL du projet
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = la clé anon / publishable
6. **Redeploy** : ces deux variables sont intégrées au site au moment du build, elles ne comptent qu'après un nouveau déploiement.

La clé anon peut être publique : c'est la sécurité de la table (RLS) qui protège les données. Ne mets jamais la clé secrète (`service_role`) dans une variable `NEXT_PUBLIC_` : elle serait visible par tout le monde. Elle n'est utilisée que pour les groupes (section suivante), côté serveur uniquement.


## Groupes (classement entre potes)

Dans l'onglet **Groupes**, une personne crée une partie (le chef) : elle choisit le zip et les réglages (nombre max de joueurs de 2 à 30, temps par question ou sans limite, durée d'ouverture de 1 h à 7 jours, difficulté, etc.). Les autres rejoignent avec le code à 6 caractères ou le lien d'invitation, chacun a **une seule tentative** et le **classement + la correction n'apparaissent qu'à la fin** (clôture par le chef, fin du temps d'ouverture, ou groupe complet dont tout le monde a terminé). Option **« Tout le monde avance ensemble »** : le chef lance la partie quand tout le monde est dans la salle, puis on passe à la question suivante quand tous ont répondu (ou quand le temps est écoulé : les absents ont 0 ; le chef peut aussi forcer le passage). Personne ne peut rejoindre après le lancement. Le chrono est vérifié par le serveur : recharger la page ne le remet pas à zéro. Limite : 5 groupes créés par personne et par 24 h (pour protéger les quotas IA).

Mise en place (après la section précédente) :

1. **SQL Editor** : exécute `supabase/groups.sql` (relançable sans risque, à refaire après chaque mise à jour du fichier).
2. Dans Vercel, ajoute la variable `SUPABASE_SERVICE_ROLE_KEY` = la clé **Secret** (`sb_secret_…`, Project Settings → API Keys), de type *Sensitive/Secret*, **sans** préfixe `NEXT_PUBLIC_`, puis **Redeploy**.

Les tables de groupes n'ont aucune policy RLS : seul le serveur (avec cette clé) peut les lire, ce qui empêche quiconque de lire les bonnes réponses depuis son navigateur. Sans cette variable, l'onglet Groupes répond « non configuré » et le reste du site marche normalement.


## Bibliothèque de projets

L'onglet **Bibliothèque** garde des quiz figés (le zip n'est jamais conservé) : chaque projet est **privé** (toi seul) ou **public** (tous les inscrits peuvent le jouer seul ou en faire un groupe, sans re-générer de quiz). Chaque projet public a son **classement** : le meilleur score de chaque joueur, affiché avec un **pseudo public** (jamais l'e-mail). Les bonnes réponses ne sont montrées qu'à la fin d'une tentative. Chaque projet a un **stock de questions** (jusqu'à 30) : à chaque partie, tu reçois en priorité celles que tu as vues le moins, donc tu fais tout le tour du stock avant de revoir une question. Le classement compare des pourcentages (les tirages diffèrent). Limite : 5 projets ajoutés par personne et par 24 h.

Attention : les extraits de code cités dans les questions d'un projet public sont visibles par les joueurs. Ne publie pas un projet qui contient des mots de passe ou des clés d'API.

Mise en place : exécute `supabase/library.sql` (à relancer après chaque mise à jour : il ajoute les colonnes manquantes) dans le SQL Editor (aucune nouvelle variable Vercel, c'est la même clé Secret que pour les groupes).

## En local (optionnel)

```bash
npm install
cp .env.example .env.local   # puis remplis les clés
npm run dev
```

## Comment ça marche

- `POST /api/generate` : reçoit le zip, ignore `node_modules`, `.git`, `build`, binaires, lockfiles et fichiers `.env`, masque les secrets évidents (clés API, mots de passe), sélectionne les fichiers les plus importants dans la limite de contexte du fournisseur, puis demande à l'IA des questions en JSON. Les extraits de code affichés sont re-extraits depuis le vrai fichier (pas d'extrait inventé par l'IA).
- `POST /api/evaluate` : envoie la question, l'extrait et ta réponse à l'IA, qui renvoie un score, un feedback et la réponse attendue.
- Le zip n'est jamais stocké. Avec Supabase configuré, seuls le score et le détail des réponses sont enregistrés sur le compte de la personne (table `quiz_sessions`) ; sans Supabase, l'historique des derniers quiz reste dans le `localStorage` du navigateur.
- Le code du zip est seulement lu, jamais exécuté.

## Limites

- Zip de 4 Mo maximum (limite des requêtes Vercel). Retire `node_modules`, `build`, `.git` avant de zipper.
- 300 lignes max par fichier envoyé à l'IA.
- Groq gratuit a une limite de tokens/minute faible : le code envoyé est donc plafonné à ~22 000 caractères (réglable via `GROQ_CONTEXT_CHARS`). Gemini accepte bien plus (`GEMINI_CONTEXT_CHARS`).
- Modèles par défaut : `gemini-2.5-flash` et `llama-3.3-70b-versatile`, modifiables avec `GEMINI_MODEL` et `GROQ_MODEL` si ces noms changent.

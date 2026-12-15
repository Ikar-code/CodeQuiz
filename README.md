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

## En local (optionnel)

```bash
npm install
cp .env.example .env.local   # puis remplis les clés
npm run dev
```

## Comment ça marche

- `POST /api/generate` : reçoit le zip, ignore `node_modules`, `.git`, `build`, binaires, lockfiles et fichiers `.env`, masque les secrets évidents (clés API, mots de passe), sélectionne les fichiers les plus importants dans la limite de contexte du fournisseur, puis demande à l'IA des questions en JSON. Les extraits de code affichés sont re-extraits depuis le vrai fichier (pas d'extrait inventé par l'IA).
- `POST /api/evaluate` : envoie la question, l'extrait et ta réponse à l'IA, qui renvoie un score, un feedback et la réponse attendue.
- Rien n'est stocké côté serveur. L'historique des derniers quiz est gardé dans le `localStorage` de ton navigateur.
- Le code du zip est seulement lu, jamais exécuté.

## Limites

- Zip de 4 Mo maximum (limite des requêtes Vercel). Retire `node_modules`, `build`, `.git` avant de zipper.
- 300 lignes max par fichier envoyé à l'IA.
- Groq gratuit a une limite de tokens/minute faible : le code envoyé est donc plafonné à ~22 000 caractères (réglable via `GROQ_CONTEXT_CHARS`). Gemini accepte bien plus (`GEMINI_CONTEXT_CHARS`).
- Modèles par défaut : `gemini-2.5-flash` et `llama-3.3-70b-versatile`, modifiables avec `GEMINI_MODEL` et `GROQ_MODEL` si ces noms changent.

// Bibliothèque de projets (serveur uniquement).
import { admin } from "./admin";
import { HttpError, must, cleanPseudo, computeScore } from "./groups";
import { str, evaluateAnswer } from "./evaluate";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_LIBRARY_PER_DAY = 5;

// Un projet privé n'existe que pour son propriétaire (404 pour les autres : on ne révèle pas qu'il existe).
export async function loadItem(id, userId) {
  if (!UUID_RE.test(String(id))) throw new HttpError(404, "Projet introuvable.");
  const item = must(await admin().from("quiz_library").select("*").eq("id", id).maybeSingle());
  if (!item || (item.visibility !== "public" && item.owner_id !== userId)) throw new HttpError(404, "Projet introuvable.");
  return item;
}

export async function getProfile(userId) {
  return must(await admin().from("quiz_profiles").select("pseudo").eq("user_id", userId).maybeSingle());
}

export async function requireProfile(userId) {
  const p = await getProfile(userId);
  if (!p) throw new HttpError(409, "Choisis d'abord ton pseudo public.", { needProfile: true });
  return p;
}

export async function pseudosFor(userIds) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return new Map();
  const rows = must(await admin().from("quiz_profiles").select("user_id, pseudo").in("user_id", ids));
  return new Map((rows || []).map((r) => [r.user_id, r.pseudo]));
}

// Fiche publique d'un projet : JAMAIS les questions.
export const ITEM_COLUMNS = "id, owner_id, title, project, resume, specialty, difficulty, visibility, question_count, created_at";

// Enregistre le résultat d'une tentative terminée : le meilleur score de chaque joueur fait le classement.
export async function recordScore(libraryId, userId, answers, total) {
  const db = admin();
  const { score, pct } = computeScore(answers, total);
  const timeMs = (answers || []).reduce((a, r) => a + (Number(r.time_ms) || 0), 0);
  const row = must(await db.from("quiz_library_scores").select("*").eq("library_id", libraryId).eq("user_id", userId).maybeSingle());
  if (!row) {
    const { error } = await db.from("quiz_library_scores").insert({
      library_id: libraryId, user_id: userId, best_pct: pct, best_score: score, best_time_ms: timeMs, plays: 1,
    });
    if (!error) return { pct, score };
    if (error.code !== "23505") throw new Error(error.message);
    return recordScore(libraryId, userId, answers, total); // une autre requête vient de l'insérer
  }
  const better = pct > row.best_pct || (pct === row.best_pct && timeMs < Number(row.best_time_ms));
  const patch = { plays: row.plays + 1, updated_at: new Date().toISOString() };
  if (better) Object.assign(patch, { best_pct: pct, best_score: score, best_time_ms: timeMs });
  must(await db.from("quiz_library_scores").update(patch).eq("library_id", libraryId).eq("user_id", userId).select("user_id"));
  return { pct, score };
}

// Classement d'un projet : meilleur % d'abord, puis temps total le plus court.
export async function buildLibraryRanking(libraryId, userId) {
  const rows = must(await admin().from("quiz_library_scores").select("*").eq("library_id", libraryId)) || [];
  const names = await pseudosFor(rows.map((r) => r.user_id));
  const list = rows
    .map((r) => ({
      userId: r.user_id,
      pseudo: names.get(r.user_id) || "Joueur",
      pct: r.best_pct,
      score: Number(r.best_score),
      timeMs: Number(r.best_time_ms),
      plays: r.plays,
    }))
    .sort((a, b) => b.pct - a.pct || a.timeMs - b.timeMs || a.pseudo.localeCompare(b.pseudo))
    .slice(0, 100);
  list.forEach((r, i) => {
    r.rank = i > 0 && list[i - 1].pct === r.pct && list[i - 1].timeMs === r.timeMs ? list[i - 1].rank : i + 1;
  });
  return list.map(({ userId: uid, ...r }) => ({ ...r, isMe: uid === userId, answered: 1, finished: true }));
}

// Correction d'une réponse (QCM : immédiate ; ouverte : par l'IA). Même barème que les groupes.
export async function gradeAnswer(q, body, specialty, timeMs) {
  if (q.type === "qcm") {
    const choice = Number(body.choice);
    const valid = Number.isInteger(choice) && choice >= 0 && choice < q.options.length;
    const ok = valid && choice === q.bonne_reponse;
    return {
      score: ok ? 10 : 0, verdict: ok ? "correct" : "incorrect", choice: valid ? choice : null,
      answer: valid ? q.options[choice] : "", time_ms: timeMs,
    };
  }
  const text = str(body.text, 4000).trim();
  const ev = await evaluateAnswer({
    question: q.question, fichier: q.fichier, extrait: q.extrait, contexte: q.contexte || [],
    reponse_attendue: q.reponse_attendue, answer: text, specialty: specialty || "general",
  });
  return { score: ev.score, verdict: ev.verdict, answer: text, feedback: ev.feedback, reponse_ideale: ev.reponse_ideale, time_ms: timeMs };
}

export { cleanPseudo };

// ---------- Stock de questions : tirage « les moins vues d'abord » ----------

// Les questions que ce joueur a vues le moins souvent passent en premier (égalité : au hasard),
// donc il fait tout le tour du stock avant de revoir une question. L'ordre de jeu est ensuite mélangé.
export function drawIndices(bankSize, n, seen = {}) {
  const all = Array.from({ length: bankSize }, (_, i) => ({ i, c: Number(seen[i] || 0), r: Math.random() }));
  all.sort((a, b) => a.c - b.c || a.r - b.r);
  const picked = all.slice(0, Math.min(n, bankSize)).map((x) => x.i);
  for (let i = picked.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [picked[i], picked[j]] = [picked[j], picked[i]];
  }
  return picked;
}

export function bumpSeen(seen, picked) {
  const next = { ...(seen || {}) };
  for (const i of picked) next[i] = Number(next[i] || 0) + 1;
  return next;
}

// Questions de la tentative en cours (les anciennes lignes sans tirage jouent les premières questions du stock).
export function runPicked(item, run) {
  if (Array.isArray(run?.picked) && run.picked.length) return run.picked;
  return Array.from({ length: Math.min(item.question_count, item.questions.length) }, (_, i) => i);
}

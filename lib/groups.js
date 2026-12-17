// Logique des parties de groupe (serveur uniquement).
import { NextResponse } from "next/server";
import { randomInt } from "node:crypto";
import { admin, adminEnabled } from "./admin";
import { authEnabled, requireUser } from "./auth";
import { UserError } from "./zip";

// Marge pour la latence réseau : une réponse arrivée avec moins de 3 s de retard est acceptée.
export const GRACE_MS = 3000;
export const MAX_GROUPS_PER_DAY = 5;

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // sans 0/O, 1/I/L : lisible à l'oral
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const json = (body, status = 200) => NextResponse.json(body, { status });

// Résultat d'une requête Supabase : renvoie les données ou lève une vraie erreur.
export function must({ data, error }) {
  if (error) throw new Error(error.message || "Erreur base de données.");
  return data;
}

// Enveloppe commune des routes de groupes : configuration, connexion, erreurs.
export function apiRoute(handler) {
  return async (req, ctx) => {
    try {
      if (!authEnabled() || !adminEnabled()) {
        return json(
          { error: "Les groupes et la bibliothèque ne sont pas configurés (variables Supabase manquantes sur le serveur)." },
          503
        );
      }
      const auth = await requireUser(req);
      if (auth.error) return json({ error: auth.error }, 401);
      const params = ctx?.params ? await ctx.params : {};
      return await handler({ req, user: auth.user, params });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
      if (e instanceof UserError) return json({ error: e.message }, e.status || 400);
      console.error("[groups]", e);
      return json({ error: e.message || "Erreur interne." }, 500);
    }
  };
}

// ---------- Saisie ----------

export function makeCode(len = 6) {
  let s = "";
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

export const normalizeCode = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);

export const cleanPseudo = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 24);

export function intInRange(value, min, max, fallback) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// ---------- Chargement ----------

export async function loadGroup(id) {
  if (!UUID_RE.test(String(id))) throw new HttpError(404, "Groupe introuvable.");
  const db = admin();
  const group = must(await db.from("quiz_groups").select("*").eq("id", id).maybeSingle());
  if (!group) throw new HttpError(404, "Groupe introuvable.");
  const members = must(await db.from("quiz_group_members").select("*").eq("group_id", id));
  return { group, members: members || [] };
}

export function findMember(members, userId) {
  return members.find((m) => m.user_id === userId) || null;
}

// ---------- État de la partie ----------

export function memberStatus(m) {
  if (!m.started_at) return "not_started";
  return m.finished_at ? "finished" : "in_progress";
}

// La partie est terminée (résultats visibles) si : le chef l'a clôturée, la date de fin est passée,
// ou le groupe est complet et tout le monde a fini.
export function isEnded(group, members, now = Date.now()) {
  if (group.closed_at) return true;
  if (now >= new Date(group.closes_at).getTime()) return true;
  // Mode synchronisé : la partie est finie quand tout le monde a passé la dernière question.
  if (group.sync) return members.length > 0 && members.every((m) => m.finished_at);
  return members.length >= group.max_players && members.every((m) => m.finished_at);
}

// ---------- Timer (vérifié côté serveur) ----------

export function secondsLeft(group, member, now = Date.now()) {
  const secs = group.seconds_per_question;
  if (!secs || !member.question_started_at) return null;
  const end = new Date(member.question_started_at).getTime() + secs * 1000;
  return Math.max(0, Math.ceil((end - now) / 1000));
}

// Si la personne a laissé passer le temps (onglet fermé, rechargement…), les questions en retard
// sont comptées 0 : recharger la page ne remet jamais le chrono à zéro.
export function advanceOverdue(group, member, now = Date.now()) {
  const secs = group.seconds_per_question;
  const total = group.questions.length;
  if (!secs || !member.started_at || member.finished_at) return { member, changed: false };

  const m = { ...member, answers: [...(member.answers || [])] };
  let qstart = new Date(m.question_started_at).getTime();
  let changed = false;

  while (m.current_index < total && now > qstart + secs * 1000 + GRACE_MS) {
    m.answers.push({ index: m.current_index, score: 0, verdict: "timeout", answer: "", time_ms: secs * 1000 });
    m.current_index += 1;
    qstart += secs * 1000;
    changed = true;
  }
  if (changed) {
    m.question_started_at = new Date(qstart).toISOString();
    if (m.current_index >= total) m.finished_at = new Date(qstart).toISOString();
  }
  return { member: m, changed };
}

// Enregistre la progression, seulement si personne ne l'a modifiée entre-temps (évite les doubles réponses).
export async function saveProgress(groupId, before, after) {
  const rows = must(
    await admin()
      .from("quiz_group_members")
      .update({
        current_index: after.current_index,
        question_started_at: after.question_started_at,
        answers: after.answers,
        finished_at: after.finished_at,
      })
      .eq("group_id", groupId)
      .eq("user_id", before.user_id)
      .eq("current_index", before.current_index)
      .select("user_id")
  );
  return Array.isArray(rows) && rows.length > 0;
}

// ---------- Questions ----------

// Version d'une question envoyée au joueur : AUCUNE bonne réponse, AUCUNE explication.
export function publicQuestion(q, index) {
  const out = {
    index,
    type: q.type,
    difficulte: q.difficulte,
    fichier: q.fichier,
    ligne: q.ligne,
    extrait: q.extrait,
    contexte: q.contexte || [],
    question: q.question,
  };
  if (q.type === "qcm") out.options = q.options;
  return out;
}

// ---------- Scores et classement ----------

const round1 = (n) => Math.round(n * 10) / 10;

export function computeScore(answers, total) {
  const sum = (answers || []).reduce((a, r) => a + (Number(r.score) || 0), 0);
  return { score: round1(sum), pct: Math.round((sum / (total * 10)) * 100) };
}

// Classement : meilleur score d'abord, puis temps total le plus court, puis pseudo.
export function buildRanking(group, members) {
  const total = group.questions.length;
  const rows = members.map((m) => {
    const { score, pct } = computeScore(m.answers, total);
    const timeMs = (m.answers || []).reduce((a, r) => a + (Number(r.time_ms) || 0), 0);
    return {
      userId: m.user_id,
      pseudo: m.pseudo,
      pct,
      score,
      timeMs,
      answered: (m.answers || []).length,
      finished: Boolean(m.finished_at),
    };
  });
  rows.sort((a, b) => b.pct - a.pct || a.timeMs - b.timeMs || a.pseudo.localeCompare(b.pseudo));
  rows.forEach((r, i) => {
    r.rank = i > 0 && rows[i - 1].pct === r.pct && rows[i - 1].timeMs === r.timeMs ? rows[i - 1].rank : i + 1;
  });
  return rows;
}

// Correction d'une réponse ouverte par l'IA. Utilisé par le mode solo (/api/evaluate) et par les groupes.
import { callJSON } from "./llm";
import { EVALUATE_SYSTEM, buildEvaluateUser } from "./prompts";

export const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

export const verdictOf = (score) => (score >= 7 ? "correct" : score >= 4 ? "partiel" : "incorrect");

/**
 * Renvoie { score (0-10), verdict, feedback, reponse_ideale, provider? }.
 * Une réponse vide vaut 0 sans appeler l'IA.
 */
export async function evaluateAnswer({
  question,
  fichier = "",
  extrait = "",
  contexte = [],
  reponse_attendue = "",
  answer,
  specialty = "general",
  provider = "auto",
}) {
  if (!answer || !answer.trim()) {
    return { score: 0, verdict: "incorrect", feedback: "Aucune réponse donnée.", reponse_ideale: reponse_attendue };
  }

  const { data, provider: used } = await callJSON({
    system: EVALUATE_SYSTEM,
    provider,
    temperature: 0.2,
    buildUser: () => buildEvaluateUser({ question, fichier, extrait, contexte, reponse_attendue, answer, specialty }),
  });

  const raw = Number(data.score);
  const score = Number.isFinite(raw) ? Math.min(10, Math.max(0, Math.round(raw * 10) / 10)) : 0;

  return {
    score,
    verdict: verdictOf(score),
    feedback: str(data.feedback, 2000) || "Pas de commentaire.",
    reponse_ideale: str(data.reponse_ideale, 2000) || reponse_attendue,
    provider: used,
  };
}

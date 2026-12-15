import { NextResponse } from "next/server";
import { callJSON } from "../../../lib/llm";
import { requireUser } from "../../../lib/auth";
import { EVALUATE_SYSTEM, SPECIALTY_LABEL, buildEvaluateUser } from "../../../lib/prompts";

export const runtime = "nodejs";
export const maxDuration = 30;

const PROVIDERS = ["auto", "gemini", "groq"];
const SPECIALTIES = Object.keys(SPECIALTY_LABEL);
const fail = (message, status = 500) => NextResponse.json({ error: message }, { status });

const str = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

export async function POST(req) {
  try {
    const auth = await requireUser(req);
    if (auth.error) return fail(auth.error, 401);

    const body = await req.json();

    const question = str(body.question, 1500).trim();
    const answer = str(body.answer, 4000).trim();
    const fichier = str(body.fichier, 300);
    const extrait = str(body.extrait, 4000);
    const contexte = (Array.isArray(body.contexte) ? body.contexte : [])
      .slice(0, 2)
      .map((c) => ({ fichier: str(c?.fichier, 300), extrait: str(c?.extrait, 3000) }))
      .filter((c) => c.extrait);
    const reponse_attendue = str(body.reponse_attendue, 2000);
    const provider = PROVIDERS.includes(body.provider) ? body.provider : "auto";
    const specialty = SPECIALTIES.includes(body.specialty) ? body.specialty : "general";

    if (!question) return fail("Question manquante.", 400);

    if (!answer) {
      return NextResponse.json({
        score: 0,
        verdict: "incorrect",
        feedback: "Aucune réponse donnée.",
        reponse_ideale: reponse_attendue,
      });
    }

    const { data, provider: used } = await callJSON({
      system: EVALUATE_SYSTEM,
      provider,
      temperature: 0.2,
      buildUser: () => buildEvaluateUser({ question, fichier, extrait, contexte, reponse_attendue, answer, specialty }),
    });

    const raw = Number(data.score);
    const score = Number.isFinite(raw) ? Math.min(10, Math.max(0, Math.round(raw * 10) / 10)) : 0;

    return NextResponse.json({
      score,
      verdict: score >= 7 ? "correct" : score >= 4 ? "partiel" : "incorrect",
      feedback: str(data.feedback, 2000) || "Pas de commentaire.",
      reponse_ideale: str(data.reponse_ideale, 2000) || reponse_attendue,
      provider: used,
    });
  } catch (e) {
    console.error("[evaluate]", e);
    return fail(e.message || "Erreur interne.", 500);
  }
}

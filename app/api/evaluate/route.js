import { NextResponse } from "next/server";
import { requireUser } from "../../../lib/auth";
import { evaluateAnswer, str } from "../../../lib/evaluate";
import { PROVIDERS, SPECIALTIES } from "../../../lib/generate";

export const runtime = "nodejs";
export const maxDuration = 30;

const fail = (message, status = 500) => NextResponse.json({ error: message }, { status });

export async function POST(req) {
  try {
    const auth = await requireUser(req);
    if (auth.error) return fail(auth.error, 401);

    const body = await req.json();

    const question = str(body.question, 1500).trim();
    if (!question) return fail("Question manquante.", 400);

    const contexte = (Array.isArray(body.contexte) ? body.contexte : [])
      .slice(0, 2)
      .map((c) => ({ fichier: str(c?.fichier, 300), extrait: str(c?.extrait, 3000) }))
      .filter((c) => c.extrait);

    const result = await evaluateAnswer({
      question,
      fichier: str(body.fichier, 300),
      extrait: str(body.extrait, 4000),
      contexte,
      reponse_attendue: str(body.reponse_attendue, 2000),
      answer: str(body.answer, 4000).trim(),
      specialty: SPECIALTIES.includes(body.specialty) ? body.specialty : "general",
      provider: PROVIDERS.includes(body.provider) ? body.provider : "auto",
    });

    return NextResponse.json(result);
  } catch (e) {
    console.error("[evaluate]", e);
    return fail(e.message || "Erreur interne.", 500);
  }
}

import { NextResponse } from "next/server";
import { extractProject, buildContext, resolveExcerpt, LIMITS, UserError } from "../../../lib/zip";
import { callJSON, contextBudget } from "../../../lib/llm";
import { requireUser } from "../../../lib/auth";
import { GENERATE_SYSTEM, SPECIALTY_LABEL, buildGenerateUser } from "../../../lib/prompts";

export const runtime = "nodejs";
export const maxDuration = 60;

const DIFFICULTIES = ["debutant", "intermediaire", "expert"];
const MODES = ["qcm", "ouverte", "mixte"];
const SPECIALTIES = Object.keys(SPECIALTY_LABEL);
const PROVIDERS = ["auto", "gemini", "groq"];

const fail = (message, status = 500) => NextResponse.json({ error: message }, { status });

function shuffleOptions(options, correctIndex) {
  const items = options.map((text, i) => ({ text, correct: i === correctIndex }));
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return { options: items.map((o) => o.text), bonne_reponse: items.findIndex((o) => o.correct) };
}

// Extraits "contexte" (fonction définie ailleurs, etc.) : on les re-extrait aussi depuis les vrais fichiers.
// Un extrait introuvable, identique au principal ou en double est ignoré.
function resolveContexte(list, project, main) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const c of list.slice(0, 2)) {
    if (!c || typeof c !== "object") continue;
    const r = resolveExcerpt(project, c.fichier, c.extrait);
    if (!r.extrait) continue;
    if (r.fichier === main.fichier && r.ligne === main.ligne) continue;
    if (out.some((o) => o.fichier === r.fichier && o.ligne === r.ligne)) continue;
    out.push(r);
  }
  return out;
}

function normalizeQuestion(q, project) {
  if (!q || typeof q.question !== "string" || q.question.trim().length < 8) return null;

  const { fichier, extrait, ligne } = resolveExcerpt(project, q.fichier, q.extrait);
  const contexte = resolveContexte(q.contexte, project, { fichier, ligne });
  const difficulte = ["facile", "moyen", "difficile"].includes(q.difficulte) ? q.difficulte : "moyen";

  const validQcm =
    q.type === "qcm" &&
    Array.isArray(q.options) &&
    q.options.length >= 2 &&
    q.options.every((o) => typeof o === "string" && o.trim()) &&
    Number.isInteger(q.bonne_reponse) &&
    q.bonne_reponse >= 0 &&
    q.bonne_reponse < q.options.length;

  const base = {
    difficulte,
    fichier,
    extrait,
    ligne,
    contexte,
    question: q.question.trim(),
    explication: String(q.explication || "").trim(),
  };

  if (validQcm) {
    const shuffled = shuffleOptions(q.options.map((o) => o.trim()), q.bonne_reponse);
    return { ...base, type: "qcm", ...shuffled };
  }

  return {
    ...base,
    type: "ouverte",
    reponse_attendue: String(q.reponse_attendue || q.explication || "").trim(),
  };
}

export async function POST(req) {
  try {
    const auth = await requireUser(req);
    if (auth.error) return fail(auth.error, 401);

    const form = await req.formData();
    const file = form.get("zip");

    if (!file || typeof file === "string") return fail("Aucun fichier .zip reçu.", 400);
    if (!file.name.toLowerCase().endsWith(".zip")) return fail("Le fichier doit être un .zip.", 400);
    if (file.size > LIMITS.maxZipBytes) {
      return fail(`Zip trop gros (max ${LIMITS.maxZipBytes / 1024 / 1024} Mo). Retire node_modules, build, .git…`, 413);
    }

    const count = Math.min(15, Math.max(3, parseInt(form.get("count"), 10) || 8));
    const difficulty = DIFFICULTIES.includes(form.get("difficulty")) ? form.get("difficulty") : "intermediaire";
    const mode = MODES.includes(form.get("mode")) ? form.get("mode") : "mixte";
    const specialty = SPECIALTIES.includes(form.get("specialty")) ? form.get("specialty") : "general";
    const provider = PROVIDERS.includes(form.get("provider")) ? form.get("provider") : "auto";

    const project = await extractProject(Buffer.from(await file.arrayBuffer()));
    if (project.files.length === 0) {
      throw new UserError("Aucun fichier de code exploitable trouvé dans ce zip.");
    }

    const projectName = file.name.replace(/\.zip$/i, "");
    let lastContext = { included: [] };

    const { data, provider: used } = await callJSON({
      system: GENERATE_SYSTEM,
      provider,
      temperature: 0.5,
      buildUser: (p) => {
        lastContext = buildContext(project, contextBudget(p));
        return buildGenerateUser({
          projectName,
          count,
          difficulty,
          mode,
          specialty,
          tree: project.tree,
          stats: project.stats,
          context: lastContext.text,
        });
      },
    });

    const questions = (Array.isArray(data.questions) ? data.questions : [])
      .map((q) => normalizeQuestion(q, project))
      .filter(Boolean)
      .slice(0, count);

    if (questions.length === 0) {
      throw new Error("L'IA n'a produit aucune question exploitable. Réessaie.");
    }

    return NextResponse.json({
      projectName,
      resume: typeof data.resume === "string" ? data.resume : "",
      questions,
      meta: {
        provider: used,
        filesTotal: project.stats.keptCount,
        filesSent: lastContext.included.length,
        languages: project.stats.languages,
      },
    });
  } catch (e) {
    if (e instanceof UserError) return fail(e.message, 400);
    console.error("[generate]", e);
    return fail(e.message || "Erreur interne.", 500);
  }
}

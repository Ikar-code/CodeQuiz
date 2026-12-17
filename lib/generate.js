// Génération d'un quiz à partir d'un zip. Utilisé par le mode solo (/api/generate) et par la création d'un groupe.
import { extractProject, buildContext, resolveExcerpt, LIMITS, UserError } from "./zip";
import { callJSON, contextBudget } from "./llm";
import { GENERATE_SYSTEM, SPECIALTY_LABEL, buildGenerateUser } from "./prompts";

export const DIFFICULTIES = ["debutant", "intermediaire", "expert"];
export const MODES = ["qcm", "ouverte", "mixte"];
export const SPECIALTIES = Object.keys(SPECIALTY_LABEL);
export const PROVIDERS = ["auto", "gemini", "groq"];

// Vérifie le fichier envoyé dans un formulaire (champ "zip").
export function readZipUpload(form) {
  const file = form.get("zip");
  if (!file || typeof file === "string") throw new UserError("Aucun fichier .zip reçu.");
  if (!file.name.toLowerCase().endsWith(".zip")) throw new UserError("Le fichier doit être un .zip.");
  if (file.size > LIMITS.maxZipBytes) {
    throw Object.assign(
      new UserError(`Zip trop gros (max ${LIMITS.maxZipBytes / 1024 / 1024} Mo). Retire node_modules, build, .git…`),
      { status: 413 }
    );
  }
  return file;
}

// Lit et valide les réglages du quiz (nombre de questions, niveau, type, spécialité, IA).
export function readQuizOptions(form) {
  return {
    count: Math.min(15, Math.max(3, parseInt(form.get("count"), 10) || 8)),
    difficulty: DIFFICULTIES.includes(form.get("difficulty")) ? form.get("difficulty") : "intermediaire",
    mode: MODES.includes(form.get("mode")) ? form.get("mode") : "mixte",
    specialty: SPECIALTIES.includes(form.get("specialty")) ? form.get("specialty") : "general",
    provider: PROVIDERS.includes(form.get("provider")) ? form.get("provider") : "auto",
  };
}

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

/**
 * @param buffer       contenu du zip
 * @param projectName  nom affiché (nom du fichier sans .zip)
 * @returns { projectName, resume, questions, meta }
 */
export async function generateQuiz({ buffer, projectName, count, difficulty, mode, specialty, provider, focus, project: extracted }) {
  const project = extracted || (await extractProject(buffer));
  if (project.files.length === 0) {
    throw new UserError("Aucun fichier de code exploitable trouvé dans ce zip.");
  }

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
        focus,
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

  return {
    projectName,
    resume: typeof data.resume === "string" ? data.resume : "",
    questions,
    meta: {
      provider: used,
      filesTotal: project.stats.keptCount,
      filesSent: lastContext.included.length,
      languages: project.stats.languages,
    },
  };
}

export const MAX_BANK = 30;

// Un « stock » de questions pour la bibliothèque : plus de questions que ce qu'on joue à chaque partie.
// Au-delà de 15 questions, on fait deux séries en parallèle sur des angles différents (réponses plus courtes, plus variées).
export async function generateBank({ buffer, projectName, bankCount, difficulty, mode, specialty, provider }) {
  const bank = Math.min(MAX_BANK, Math.max(1, bankCount));
  const common = { buffer, projectName, difficulty, mode, specialty, provider };
  if (bank <= 15) return generateQuiz({ ...common, count: bank });

  const project = await extractProject(buffer);
  const half = Math.ceil(bank / 2);
  const results = await Promise.allSettled([
    generateQuiz({ ...common, project, count: half, focus: "fonctionnement du code : logique, données, calculs, fonctions et leurs résultats" }),
    generateQuiz({ ...common, project, count: bank - half, focus: "robustesse et architecture : sécurité, validation des entrées, gestion des erreurs, configuration, organisation des fichiers" }),
  ]);
  const done = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
  if (!done.length) throw results[0].reason;

  // Fusion sans doublons (même énoncé).
  const seen = new Set();
  const questions = [];
  for (const q of done.flatMap((d) => d.questions)) {
    const key = q.question.toLowerCase().replace(/\W+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    questions.push(q);
  }
  return { ...done[0], questions: questions.slice(0, MAX_BANK) };
}

// Appel unifié Gemini / Groq, sortie JSON, avec fallback automatique.

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const GROQ_MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

class ProviderError extends Error {
  constructor(provider, status, detail) {
    super(`${provider} (HTTP ${status}) ${String(detail).slice(0, 200)}`);
    this.provider = provider;
    this.status = status;
    this.detail = String(detail);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Erreurs passagères (serveur surchargé, trop de requêtes d'un coup) : on réessaie avant de changer de fournisseur.
const isTransient = (e) => e instanceof ProviderError && [429, 500, 502, 503, 504].includes(e.status);

// Groq renvoie 400 « json_validate_failed » quand le modèle produit un JSON cassé,
// mais il joint le texte produit (failed_generation) : on tente de le réparer.
function groqFailedGeneration(e) {
  if (!(e instanceof ProviderError) || e.provider !== "groq" || e.status !== 400) return null;
  if (!/json_validate_failed/.test(e.detail)) return null;
  try {
    return JSON.parse(e.detail)?.error?.failed_generation || "";
  } catch {
    const m = e.detail.match(/"failed_generation"\s*:\s*"([\s\S]*)"\s*}\s*}?\s*$/);
    return m ? m[1].replace(/\\n/g, "\n").replace(/\\"/g, '"') : "";
  }
}

export function availableProviders() {
  const list = [];
  if (process.env.GEMINI_API_KEY) list.push("gemini");
  if (process.env.GROQ_API_KEY) list.push("groq");
  return list;
}

// Quantité de code (en caractères) envoyée selon le fournisseur.
// Groq (gratuit) a une limite de tokens/minute faible, Gemini accepte beaucoup plus.
export function contextBudget(provider) {
  if (provider === "groq") return Number(process.env.GROQ_CONTEXT_CHARS || 22000);
  return Number(process.env.GEMINI_CONTEXT_CHARS || 250000);
}

async function safeText(res) {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

async function callGemini({ system, user, temperature }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": process.env.GEMINI_API_KEY,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { temperature, responseMimeType: "application/json" },
    }),
  });
  if (!res.ok) throw new ProviderError("gemini", res.status, await safeText(res));
  const data = await res.json();
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  if (!text) throw new ProviderError("gemini", 502, "réponse vide");
  return text;
}

async function callGroq({ system, user, temperature, jsonMode = true }) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      temperature,
      ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });
  if (!res.ok) throw new ProviderError("groq", res.status, await safeText(res));
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content || "";
  if (!text) throw new ProviderError("groq", 502, "réponse vide");
  return text;
}

// Extrait un objet JSON même si le modèle ajoute des ```json ou du texte autour.
export function parseJSON(raw) {
  let text = String(raw).trim();
  text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  const attempts = [text];
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end > start) attempts.push(text.slice(start, end + 1));
  for (const t of [...attempts]) {
    // Code PHP/Windows : les « \ » non doublés (ex. \App\Models, \d) rendent le JSON invalide.
    attempts.push(t.replace(/\\(?!["\\/bfnrtu])/g, "\\\\"));
  }
  for (const t of attempts) {
    try {
      return JSON.parse(t);
    } catch {
      /* on essaie la variante suivante */
    }
  }
  throw new Error("JSON invalide renvoyé par l'IA");
}

/**
 * @param system      prompt système
 * @param buildUser   (provider) => string  — construit le prompt utilisateur selon le fournisseur
 *                    (permet d'adapter la taille du code envoyé à Groq vs Gemini)
 * @param provider    "auto" | "gemini" | "groq"
 */
export async function callJSON({ system, buildUser, provider = "auto", temperature = 0.4 }) {
  const available = availableProviders();
  if (available.length === 0) {
    throw new Error(
      "Aucune clé API configurée. Ajoute GEMINI_API_KEY et/ou GROQ_API_KEY dans les variables d'environnement."
    );
  }

  const order =
    provider === "auto" || !available.includes(provider)
      ? available
      : [provider, ...available.filter((p) => p !== provider)];

  const errors = [];
  for (const p of order) {
    const user = buildUser(p);
    let jsonMode = true; // Groq : si le mode JSON strict échoue, on retente en texte libre puis on parse nous-mêmes
    let lastKind = "";
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const raw =
          p === "gemini"
            ? await callGemini({ system, user, temperature })
            : await callGroq({ system, user, temperature: attempt > 0 ? Math.min(temperature, 0.2) : temperature, jsonMode });
        return { data: parseJSON(raw), provider: p };
      } catch (e) {
        errors.push(`${p}: ${e.message}`);
        const failed = groqFailedGeneration(e);
        if (failed !== null) {
          // JSON cassé côté Groq : on récupère le texte qu'il a produit, sinon on réessaie sans le mode JSON strict.
          try {
            if (failed) return { data: parseJSON(failed), provider: p };
          } catch {
            /* irrécupérable */
          }
          jsonMode = false;
          lastKind = "json";
          continue;
        }
        if (isTransient(e) && attempt < 2) {
          await sleep(1500 * (attempt + 1)); // 1,5 s puis 3 s
          continue;
        }
        if (e instanceof ProviderError) break; // quota, clé invalide... -> fournisseur suivant
        if (attempt >= 1) break; // JSON invalide renvoyé deux fois -> fournisseur suivant
      }
    }
  }
  throw new Error("Tous les fournisseurs IA ont échoué. " + errors.join(" | "));
}

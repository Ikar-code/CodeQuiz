// Appel unifié Gemini / Groq, sortie JSON, avec fallback automatique.

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const GROQ_MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

class ProviderError extends Error {
  constructor(provider, status, detail) {
    super(`${provider} (HTTP ${status}) ${String(detail).slice(0, 200)}`);
    this.provider = provider;
    this.status = status;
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

async function callGroq({ system, user, temperature }) {
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      temperature,
      response_format: { type: "json_object" },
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
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start !== -1 && end > start) return JSON.parse(text.slice(start, end + 1));
    throw new Error("JSON invalide renvoyé par l'IA");
  }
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
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const user = buildUser(p);
        const raw =
          p === "gemini"
            ? await callGemini({ system, user, temperature })
            : await callGroq({ system, user, temperature });
        return { data: parseJSON(raw), provider: p };
      } catch (e) {
        errors.push(`${p}: ${e.message}`);
        // Erreur HTTP (quota, clé invalide...) -> fournisseur suivant.
        // Erreur de parsing JSON -> on retente une fois le même fournisseur.
        if (e instanceof ProviderError) break;
      }
    }
  }
  throw new Error("Tous les fournisseurs IA ont échoué. " + errors.join(" | "));
}

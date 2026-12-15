// Vérification de la connexion côté serveur : protège les routes qui consomment les clés Gemini / Groq.
import { createClient } from "@supabase/supabase-js";

export function authEnabled() {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

// Renvoie { user } si la personne est connectée, { error } sinon.
// Si Supabase n'est pas configuré, tout passe (comportement d'origine).
export async function requireUser(req) {
  if (!authEnabled()) return { user: null };

  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return { error: "Connecte-toi pour utiliser CodeQuiz." };

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
  );

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return { error: "Session expirée : reconnecte-toi." };
  return { user: data.user };
}

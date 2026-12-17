import { admin } from "../../../lib/admin";
import { apiRoute, HttpError, json, cleanPseudo } from "../../../lib/groups";
import { getProfile } from "../../../lib/library";

export const runtime = "nodejs";

// Pseudo public (affiché dans les classements de la bibliothèque).
export const GET = apiRoute(async ({ user }) => {
  const p = await getProfile(user.id);
  return json({ pseudo: p?.pseudo || null });
});

export const POST = apiRoute(async ({ req, user }) => {
  const body = await req.json().catch(() => ({}));
  const pseudo = cleanPseudo(body.pseudo);
  if (pseudo.length < 2) throw new HttpError(400, "Choisis un pseudo (2 caractères minimum).");
  const db = admin();
  const existing = await getProfile(user.id);
  const { error } = existing
    ? await db.from("quiz_profiles").update({ pseudo }).eq("user_id", user.id)
    : await db.from("quiz_profiles").insert({ user_id: user.id, pseudo });
  if (error) {
    if (error.code === "23505") throw new HttpError(409, "Ce pseudo est déjà pris, choisis-en un autre.");
    throw new Error(error.message);
  }
  return json({ pseudo });
});

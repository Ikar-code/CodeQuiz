import { admin } from "../../../../lib/admin";
import { apiRoute, HttpError, json, must, cleanPseudo, normalizeCode, findMember, isEnded } from "../../../../lib/groups";

export const runtime = "nodejs";

// Rejoindre un groupe avec son code.
export const POST = apiRoute(async ({ req, user }) => {
  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(body.code);
  const pseudo = cleanPseudo(body.pseudo);
  if (code.length < 4) throw new HttpError(400, "Entre le code du groupe.");

  const db = admin();
  const group = must(
    await db.from("quiz_groups").select("id, max_players, closes_at, closed_at, sync, launched_at").eq("code", code).maybeSingle()
  );
  if (!group) throw new HttpError(404, "Aucun groupe avec ce code.");

  const members = must(await db.from("quiz_group_members").select("user_id, finished_at").eq("group_id", group.id));
  if (findMember(members, user.id)) return json({ id: group.id }); // déjà dans le groupe

  if (isEnded(group, members)) throw new HttpError(409, "Cette partie est terminée.");
  if (group.launched_at) throw new HttpError(409, "La partie a déjà été lancée par le chef : on ne peut plus rejoindre.");
  if (members.length >= group.max_players) throw new HttpError(409, "Ce groupe est complet.");
  if (pseudo.length < 2) throw new HttpError(400, "Choisis un pseudo (2 caractères minimum).");

  const { error } = await db.from("quiz_group_members").insert({ group_id: group.id, user_id: user.id, pseudo });
  if (error) {
    if (error.code === "23505") throw new HttpError(409, "Ce pseudo est déjà pris dans ce groupe.");
    throw new Error(error.message);
  }

  // Deux personnes peuvent arriver en même temps sur la dernière place : on revérifie.
  const after = must(await db.from("quiz_group_members").select("user_id, joined_at").eq("group_id", group.id));
  if (after.length > group.max_players) {
    const order = [...after].sort((a, b) => a.joined_at.localeCompare(b.joined_at) || a.user_id.localeCompare(b.user_id));
    const rank = order.findIndex((m) => m.user_id === user.id);
    if (rank >= group.max_players) {
      await db.from("quiz_group_members").delete().eq("group_id", group.id).eq("user_id", user.id);
      throw new HttpError(409, "Ce groupe est complet.");
    }
  }

  return json({ id: group.id });
});

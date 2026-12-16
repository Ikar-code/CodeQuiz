import { admin } from "../../../../../lib/admin";
import { apiRoute, HttpError, json, loadGroup } from "../../../../../lib/groups";

export const runtime = "nodejs";

// Clôturer la partie maintenant (chef uniquement) : le classement devient visible pour tout le monde.
export const POST = apiRoute(async ({ user, params }) => {
  const { group } = await loadGroup(params.id);
  if (group.owner_id !== user.id) throw new HttpError(403, "Seul le chef du groupe peut clôturer la partie.");
  if (!group.closed_at) {
    const { error } = await admin().from("quiz_groups").update({ closed_at: new Date().toISOString() }).eq("id", group.id);
    if (error) throw new Error(error.message);
  }
  return json({ ok: true });
});

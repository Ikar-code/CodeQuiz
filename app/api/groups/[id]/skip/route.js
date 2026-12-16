import { apiRoute, HttpError, json, loadGroup, isEnded } from "../../../../../lib/groups";
import { syncAdvance } from "../../../../../lib/sync";

export const runtime = "nodejs";

// Passer à la question suivante tout de suite (chef uniquement) : les joueurs qui n'ont pas répondu ont 0.
export const POST = apiRoute(async ({ user, params }) => {
  const { group, members } = await loadGroup(params.id);
  if (group.owner_id !== user.id) throw new HttpError(403, "Seul le chef du groupe peut passer la question.");
  if (!group.sync || !group.launched_at) throw new HttpError(409, "La partie n'est pas en cours.");
  if (isEnded(group, members)) throw new HttpError(409, "Cette partie est terminée.");
  await syncAdvance(group, members, { force: true });
  return json({ ok: true });
});

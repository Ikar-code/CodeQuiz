import { admin } from "../../../../../lib/admin";
import { apiRoute, HttpError, json, must, loadGroup, isEnded } from "../../../../../lib/groups";

export const runtime = "nodejs";

// Lancer la partie synchronisée (chef uniquement) : tout le monde démarre en même temps, plus personne ne peut rejoindre.
export const POST = apiRoute(async ({ user, params }) => {
  const { group, members } = await loadGroup(params.id);
  if (group.owner_id !== user.id) throw new HttpError(403, "Seul le chef du groupe peut lancer la partie.");
  if (!group.sync) throw new HttpError(409, "Ce groupe n'est pas en mode « tout le monde avance ensemble ».");
  if (isEnded(group, members)) throw new HttpError(409, "Cette partie est terminée.");
  if (group.launched_at) return json({ ok: true });
  if (members.length < 2) throw new HttpError(409, "Attends qu'au moins une autre personne ait rejoint le groupe.");

  const db = admin();
  const now = new Date().toISOString();
  const rows = must(
    await db
      .from("quiz_groups")
      .update({ launched_at: now, sync_index: 0, sync_question_started_at: now })
      .eq("id", group.id)
      .is("launched_at", null)
      .select("id")
  );
  if (rows?.length) {
    must(
      await db
        .from("quiz_group_members")
        .update({ started_at: now, question_started_at: now, current_index: 0, answers: [] })
        .eq("group_id", group.id)
    );
  }
  return json({ ok: true });
});

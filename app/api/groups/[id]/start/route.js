import { admin } from "../../../../../lib/admin";
import {
  apiRoute, HttpError, json, must, loadGroup, findMember, isEnded, advanceOverdue, saveProgress,
  publicQuestion, secondsLeft,
} from "../../../../../lib/groups";

export const runtime = "nodejs";

// Commencer (ou reprendre) sa tentative. Une seule tentative par personne ; recharger ne remet pas le chrono à zéro.
export const POST = apiRoute(async ({ user, params }) => {
  const { group, members } = await loadGroup(params.id);
  const me = findMember(members, user.id);
  if (!me) throw new HttpError(403, "Tu ne fais pas partie de ce groupe.");
  if (group.sync) throw new HttpError(409, "Dans ce groupe, c'est le chef qui lance la partie pour tout le monde.");

  if (isEnded(group, members)) throw new HttpError(409, "Cette partie est terminée.", { ended: true });
  if (me.finished_at) throw new HttpError(409, "Tu as déjà terminé ce quiz.", { finished: true });

  let current = me;
  if (!me.started_at) {
    const now = new Date().toISOString();
    const rows = must(
      await admin()
        .from("quiz_group_members")
        .update({ started_at: now, question_started_at: now, current_index: 0 })
        .eq("group_id", group.id)
        .eq("user_id", user.id)
        .is("started_at", null)
        .select("*")
    );
    // Si un autre onglet a démarré en même temps, on reprend simplement l'état enregistré.
    current = rows?.[0] || findMember((await loadGroup(params.id)).members, user.id);
  } else {
    const adv = advanceOverdue(group, me);
    if (adv.changed) {
      await saveProgress(group.id, me, adv.member);
      current = adv.member;
    }
  }

  if (current.finished_at) return json({ finished: true });

  const i = current.current_index;
  return json({
    question: publicQuestion(group.questions[i], i),
    index: i,
    total: group.questions.length,
    secondsLeft: secondsLeft(group, current),
    secondsPerQuestion: group.seconds_per_question,
  });
});

import { admin } from "../../../../lib/admin";
import {
  apiRoute, HttpError, json, loadGroup, findMember, advanceOverdue, saveProgress, isEnded, memberStatus, buildRanking,
} from "../../../../lib/groups";

export const runtime = "nodejs";

// État du groupe vu par un membre. Les scores des autres et les bonnes réponses n'apparaissent qu'à la fin.
export const GET = apiRoute(async ({ user, params }) => {
  let { group, members } = await loadGroup(params.id);
  let me = findMember(members, user.id);
  if (!me) throw new HttpError(403, "Tu ne fais pas partie de ce groupe.");

  // Questions laissées passer sans réponse : comptées 0 (le chrono ne s'arrête pas quand on ferme la page).
  const adv = advanceOverdue(group, me);
  if (adv.changed) {
    await saveProgress(group.id, me, adv.member);
    members = members.map((m) => (m.user_id === me.user_id ? adv.member : m));
    me = adv.member;
  }

  const ended = isEnded(group, members);
  const state = {
    id: group.id,
    code: group.code,
    name: group.name,
    project: group.project,
    specialty: group.specialty,
    difficulty: group.difficulty,
    maxPlayers: group.max_players,
    secondsPerQuestion: group.seconds_per_question,
    closesAt: group.closes_at,
    closedAt: group.closed_at,
    totalQuestions: group.questions.length,
    isOwner: group.owner_id === user.id,
    ended,
    me: { pseudo: me.pseudo, status: memberStatus(me), currentIndex: me.current_index },
    members: members.map((m) => ({
      pseudo: m.pseudo,
      status: memberStatus(m),
      isOwner: m.user_id === group.owner_id,
      isMe: m.user_id === user.id,
    })),
  };

  if (ended) {
    state.ranking = buildRanking(group, members).map(({ userId, ...r }) => ({ ...r, isMe: userId === user.id }));
    state.correction = group.questions.map((q, i) => ({
      index: i,
      ...q,
      mine: (me.answers || []).find((a) => a.index === i) || null,
    }));
  }

  return json(state);
});

// Supprimer le groupe (chef uniquement).
export const DELETE = apiRoute(async ({ user, params }) => {
  const { group } = await loadGroup(params.id);
  if (group.owner_id !== user.id) throw new HttpError(403, "Seul le chef du groupe peut le supprimer.");
  const { error } = await admin().from("quiz_groups").delete().eq("id", group.id);
  if (error) throw new Error(error.message);
  return json({ ok: true });
});

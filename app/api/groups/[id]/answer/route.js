import { evaluateAnswer, str } from "../../../../../lib/evaluate";
import {
  apiRoute, HttpError, json, loadGroup, findMember, isEnded, advanceOverdue, saveProgress,
  publicQuestion, secondsLeft,
} from "../../../../../lib/groups";

export const runtime = "nodejs";
export const maxDuration = 30;

// Prochaine question à envoyer au joueur (sans bonne réponse).
function nextPayload(group, member, now) {
  const i = member.current_index;
  return {
    question: publicQuestion(group.questions[i], i),
    index: i,
    total: group.questions.length,
    secondsLeft: secondsLeft(group, member, now),
    secondsPerQuestion: group.seconds_per_question,
  };
}

// Répondre à la question en cours. Le serveur vérifie le chrono, corrige, et n'affiche AUCUN résultat avant la fin.
export const POST = apiRoute(async ({ req, user, params }) => {
  const receivedAt = Date.now();
  const body = await req.json().catch(() => ({}));

  const { group, members } = await loadGroup(params.id);
  let me = findMember(members, user.id);
  if (!me) throw new HttpError(403, "Tu ne fais pas partie de ce groupe.");

  if (isEnded(group, members, receivedAt)) throw new HttpError(409, "La partie est terminée.", { ended: true });
  if (!me.started_at) throw new HttpError(409, "Commence d'abord le quiz.");
  if (me.finished_at) throw new HttpError(409, "Tu as déjà terminé ce quiz.", { finished: true });

  // Temps écoulé : la question (et les suivantes si besoin) comptent 0.
  const adv = advanceOverdue(group, me, receivedAt);
  if (adv.changed) {
    await saveProgress(group.id, me, adv.member);
    me = adv.member;
  }
  const index = Number(body.index);
  if (adv.changed || !Number.isInteger(index) || index !== me.current_index) {
    return json({
      accepted: false,
      timedOut: true,
      finished: Boolean(me.finished_at),
      next: me.finished_at ? undefined : nextPayload(group, me, receivedAt),
    });
  }

  const q = group.questions[index];
  const startedAt = new Date(me.question_started_at).getTime();
  const limitMs = (group.seconds_per_question || 3600) * 1000;
  const timeMs = Math.min(Math.max(0, receivedAt - startedAt), limitMs);

  let record;
  if (q.type === "qcm") {
    const choice = Number(body.choice);
    const valid = Number.isInteger(choice) && choice >= 0 && choice < q.options.length;
    const ok = valid && choice === q.bonne_reponse;
    record = {
      index,
      score: ok ? 10 : 0,
      verdict: ok ? "correct" : "incorrect",
      choice: valid ? choice : null,
      answer: valid ? q.options[choice] : "",
      time_ms: timeMs,
    };
  } else {
    const text = str(body.text, 4000).trim();
    const ev = await evaluateAnswer({
      question: q.question,
      fichier: q.fichier,
      extrait: q.extrait,
      contexte: q.contexte || [],
      reponse_attendue: q.reponse_attendue,
      answer: text,
      specialty: group.specialty || "general",
    });
    record = {
      index,
      score: ev.score,
      verdict: ev.verdict,
      answer: text,
      feedback: ev.feedback,
      reponse_ideale: ev.reponse_ideale,
      time_ms: timeMs,
    };
  }

  const nextIndex = index + 1;
  const done = nextIndex >= group.questions.length;
  const nowIso = new Date().toISOString(); // le chrono de la question suivante démarre après la correction
  const after = {
    ...me,
    answers: [...(me.answers || []), record],
    current_index: nextIndex,
    question_started_at: done ? me.question_started_at : nowIso,
    finished_at: done ? nowIso : null,
  };

  const saved = await saveProgress(group.id, me, after);
  if (!saved) throw new HttpError(409, "Réponse déjà enregistrée.");

  return json({
    accepted: true,
    finished: done,
    next: done ? undefined : nextPayload(group, after, Date.now()),
  });
});

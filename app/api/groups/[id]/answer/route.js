import { evaluateAnswer, str } from "../../../../../lib/evaluate";
import { admin } from "../../../../../lib/admin";
import {
  apiRoute, HttpError, json, must, loadGroup, findMember, isEnded, advanceOverdue, saveProgress,
  publicQuestion, secondsLeft, GRACE_MS,
} from "../../../../../lib/groups";
import { syncAdvance, answeredIdx } from "../../../../../lib/sync";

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

// Mode synchronisé : on répond à la question du groupe ; on passe à la suivante quand tout le monde a répondu.
async function answerSync({ body, user, params, receivedAt }) {
  let { group, members } = await loadGroup(params.id);
  let me = findMember(members, user.id);
  if (!me) throw new HttpError(403, "Tu ne fais pas partie de ce groupe.");
  if (isEnded(group, members, receivedAt)) throw new HttpError(409, "La partie est terminée.", { ended: true });
  if (!group.launched_at) throw new HttpError(409, "Le chef n'a pas encore lancé la partie.");

  const adv = await syncAdvance(group, members, { now: receivedAt });
  group = adv.group;
  members = adv.members;
  me = findMember(members, user.id);
  if (isEnded(group, members, receivedAt)) throw new HttpError(409, "La partie est terminée.", { ended: true });

  const index = Number(body.index);
  if (!Number.isInteger(index) || index !== group.sync_index) return json({ accepted: false, timedOut: true });
  if (answeredIdx(me, index)) throw new HttpError(409, "Tu as déjà répondu à cette question.");

  const q = group.questions[index];
  const secs = group.seconds_per_question;
  const startedAt = new Date(group.sync_question_started_at).getTime();
  if (secs && receivedAt > startedAt + secs * 1000 + GRACE_MS) return json({ accepted: false, timedOut: true });
  const timeMs = Math.min(Math.max(0, receivedAt - startedAt), (secs || 3600) * 1000);

  let record;
  if (q.type === "qcm") {
    const choice = Number(body.choice);
    const valid = Number.isInteger(choice) && choice >= 0 && choice < q.options.length;
    const ok = valid && choice === q.bonne_reponse;
    record = {
      index, score: ok ? 10 : 0, verdict: ok ? "correct" : "incorrect",
      choice: valid ? choice : null, answer: valid ? q.options[choice] : "", time_ms: timeMs,
    };
  } else {
    const text = str(body.text, 4000).trim();
    const ev = await evaluateAnswer({
      question: q.question, fichier: q.fichier, extrait: q.extrait, contexte: q.contexte || [],
      reponse_attendue: q.reponse_attendue, answer: text, specialty: group.specialty || "general",
    });
    record = {
      index, score: ev.score, verdict: ev.verdict, answer: text, feedback: ev.feedback,
      reponse_ideale: ev.reponse_ideale, time_ms: timeMs,
    };
  }
  record.at = new Date().toISOString();

  // La correction (IA) a pu prendre du temps : on revérifie que le groupe n'a pas déjà avancé.
  const fresh = await loadGroup(params.id);
  if (fresh.group.sync_index !== index) return json({ accepted: false, timedOut: true });
  const row = findMember(fresh.members, user.id);
  if (answeredIdx(row, index)) throw new HttpError(409, "Tu as déjà répondu à cette question.");

  const answers = [...(row.answers || []), record];
  const saved = must(
    await admin()
      .from("quiz_group_members")
      .update({ answers, current_index: answers.length })
      .eq("group_id", group.id)
      .eq("user_id", user.id)
      .eq("current_index", row.current_index)
      .select("user_id")
  );
  if (!saved?.length) return json({ accepted: false, timedOut: true });

  // Si c'était le dernier à répondre, on passe tout de suite à la question suivante.
  const after = await loadGroup(params.id);
  await syncAdvance(after.group, after.members);
  return json({ accepted: true });
}

// Répondre à la question en cours. Le serveur vérifie le chrono, corrige, et n'affiche AUCUN résultat avant la fin.
export const POST = apiRoute(async ({ req, user, params }) => {
  const receivedAt = Date.now();
  const body = await req.json().catch(() => ({}));

  const first = await loadGroup(params.id);
  if (first.group.sync) return answerSync({ body, user, params, receivedAt });
  const { group, members } = first;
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

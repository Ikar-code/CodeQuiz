import { admin } from "../../../../../lib/admin";
import { apiRoute, HttpError, json, must, publicQuestion } from "../../../../../lib/groups";
import { loadItem, gradeAnswer, recordScore, runPicked } from "../../../../../lib/library";

export const runtime = "nodejs";
export const maxDuration = 30;

const nextPayload = (item, picked, i) => ({
  question: publicQuestion(item.questions[picked[i]], i),
  index: i,
  total: picked.length,
  secondsLeft: null,
  secondsPerQuestion: null,
});

// Répondre à la question en cours. Aucun résultat n'est montré avant la fin de la tentative.
export const POST = apiRoute(async ({ req, user, params }) => {
  const receivedAt = Date.now();
  const body = await req.json().catch(() => ({}));
  const item = await loadItem(params.id, user.id);
  const db = admin();

  const run = must(await db.from("quiz_library_runs").select("*").eq("library_id", item.id).eq("user_id", user.id).maybeSingle());
  if (!run) throw new HttpError(409, "Commence d'abord le quiz.");
  if (run.finished_at) throw new HttpError(409, "Cette tentative est déjà terminée.", { finished: true });

  const picked = runPicked(item, run);
  const index = Number(body.index);
  if (!Number.isInteger(index) || index !== run.current_index) {
    return json({ accepted: false, finished: false, next: nextPayload(item, picked, run.current_index) });
  }

  const total = picked.length;
  const timeMs = Math.min(Math.max(0, receivedAt - new Date(run.question_started_at).getTime()), 3600 * 1000);
  const record = { index, ...(await gradeAnswer(item.questions[picked[index]], body, item.specialty, timeMs)) };

  const answers = [...(run.answers || []), record];
  const done = index + 1 >= total;
  const nowIso = new Date().toISOString();
  const saved = must(
    await db
      .from("quiz_library_runs")
      .update({
        answers,
        current_index: index + 1,
        question_started_at: nowIso,
        finished_at: done ? nowIso : null,
      })
      .eq("library_id", item.id)
      .eq("user_id", user.id)
      .eq("current_index", run.current_index)
      .select("user_id")
  );
  if (!saved?.length) throw new HttpError(409, "Réponse déjà enregistrée.");

  if (done) {
    await recordScore(item.id, user.id, answers, total);
    return json({ accepted: true, finished: true });
  }
  return json({ accepted: true, finished: false, next: nextPayload(item, picked, index + 1) });
});

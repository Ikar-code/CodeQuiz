import { admin } from "../../../../../lib/admin";
import { apiRoute, json, must, publicQuestion } from "../../../../../lib/groups";
import { loadItem, requireProfile, drawIndices, bumpSeen, runPicked } from "../../../../../lib/library";

export const runtime = "nodejs";

// Commencer (ou reprendre) une tentative solo. Les bonnes réponses ne quittent jamais le serveur avant la fin.
export const POST = apiRoute(async ({ user, params }) => {
  const item = await loadItem(params.id, user.id);
  await requireProfile(user.id);
  const db = admin();

  let run = must(await db.from("quiz_library_runs").select("*").eq("library_id", item.id).eq("user_id", user.id).maybeSingle());
  if (!run || run.finished_at) {
    // Nouvelle tentative : on tire les questions que ce joueur a vues le moins, et on garde son historique.
    const now = new Date().toISOString();
    const picked = drawIndices(item.questions.length, item.question_count, run?.seen);
    const fresh = {
      started_at: now, question_started_at: now, current_index: 0, answers: [], finished_at: null,
      picked, seen: bumpSeen(run?.seen, picked),
    };
    run = run
      ? must(await db.from("quiz_library_runs").update(fresh).eq("library_id", item.id).eq("user_id", user.id).select("*").single())
      : must(await db.from("quiz_library_runs").insert({ library_id: item.id, user_id: user.id, ...fresh }).select("*").single());
  }

  const picked = runPicked(item, run);
  const i = run.current_index;
  return json({
    question: publicQuestion(item.questions[picked[i]], i),
    index: i,
    total: picked.length,
    secondsLeft: null,
    secondsPerQuestion: null,
  });
});

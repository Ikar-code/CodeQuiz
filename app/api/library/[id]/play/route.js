import { admin } from "../../../../../lib/admin";
import { apiRoute, json, must, publicQuestion } from "../../../../../lib/groups";
import { loadItem, requireProfile } from "../../../../../lib/library";

export const runtime = "nodejs";

// Commencer (ou reprendre) une tentative solo. Les bonnes réponses ne quittent jamais le serveur avant la fin.
export const POST = apiRoute(async ({ user, params }) => {
  const item = await loadItem(params.id, user.id);
  await requireProfile(user.id);
  const db = admin();

  let run = must(await db.from("quiz_library_runs").select("*").eq("library_id", item.id).eq("user_id", user.id).maybeSingle());
  if (!run || run.finished_at) {
    const now = new Date().toISOString();
    if (run) must(await db.from("quiz_library_runs").delete().eq("library_id", item.id).eq("user_id", user.id).select("user_id"));
    run = must(
      await db
        .from("quiz_library_runs")
        .insert({ library_id: item.id, user_id: user.id, started_at: now, question_started_at: now, current_index: 0, answers: [] })
        .select("*")
        .single()
    );
  }

  const i = run.current_index;
  return json({
    question: publicQuestion(item.questions[i], i),
    index: i,
    total: item.questions.length,
    secondsLeft: null,
    secondsPerQuestion: null,
  });
});

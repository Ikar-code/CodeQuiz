import { admin } from "../../../../lib/admin";
import { apiRoute, HttpError, json, must, computeScore } from "../../../../lib/groups";
import { ITEM_COLUMNS, loadItem, pseudosFor, buildLibraryRanking } from "../../../../lib/library";

export const runtime = "nodejs";

// Détail d'un projet : fiche, classement, et MA dernière tentative terminée avec sa correction.
export const GET = apiRoute(async ({ user, params }) => {
  const item = await loadItem(params.id, user.id);
  const db = admin();
  const run = must(await db.from("quiz_library_runs").select("*").eq("library_id", item.id).eq("user_id", user.id).maybeSingle());
  const owners = await pseudosFor([item.owner_id]);
  const ranking = await buildLibraryRanking(item.id, user.id);

  let last = null;
  if (run?.finished_at) {
    const { score, pct } = computeScore(run.answers, item.questions.length);
    last = {
      pct,
      score,
      correction: item.questions.map((q, i) => ({ index: i, ...q, mine: (run.answers || []).find((a) => a.index === i) || null })),
    };
  }

  return json({
    id: item.id,
    title: item.title,
    project: item.project,
    resume: item.resume,
    specialty: item.specialty,
    difficulty: item.difficulty,
    visibility: item.visibility,
    questionCount: item.question_count,
    createdAt: item.created_at,
    isOwner: item.owner_id === user.id,
    owner: owners.get(item.owner_id) || "Joueur",
    inProgress: Boolean(run && !run.finished_at),
    ranking,
    last,
  });
});

// Changer le titre ou la visibilité (propriétaire uniquement).
export const PATCH = apiRoute(async ({ req, user, params }) => {
  const item = await loadItem(params.id, user.id);
  if (item.owner_id !== user.id) throw new HttpError(403, "Seul le propriétaire peut modifier ce projet.");
  const body = await req.json().catch(() => ({}));
  const patch = {};
  if (body.visibility === "public" || body.visibility === "private") patch.visibility = body.visibility;
  if (typeof body.title === "string" && body.title.trim()) patch.title = body.title.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!Object.keys(patch).length) throw new HttpError(400, "Rien à modifier.");
  must(await admin().from("quiz_library").update(patch).eq("id", item.id).select("id"));
  return json({ ok: true });
});

// Supprimer le projet, ses scores et son classement (propriétaire uniquement).
export const DELETE = apiRoute(async ({ user, params }) => {
  const item = await loadItem(params.id, user.id);
  if (item.owner_id !== user.id) throw new HttpError(403, "Seul le propriétaire peut supprimer ce projet.");
  must(await admin().from("quiz_library").delete().eq("id", item.id).select("id"));
  return json({ ok: true });
});

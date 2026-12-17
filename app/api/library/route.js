import { admin } from "../../../lib/admin";
import { generateBank, readZipUpload, readQuizOptions } from "../../../lib/generate";
import { apiRoute, HttpError, json, must } from "../../../lib/groups";
import { ITEM_COLUMNS, MAX_LIBRARY_PER_DAY, pseudosFor, requireProfile } from "../../../lib/library";

export const runtime = "nodejs";
export const maxDuration = 60;

// Liste : tous les projets publics + mes projets privés.
export const GET = apiRoute(async ({ user }) => {
  const db = admin();
  const pub = must(await db.from("quiz_library").select(ITEM_COLUMNS).eq("visibility", "public")) || [];
  const mine = must(await db.from("quiz_library").select(ITEM_COLUMNS).eq("owner_id", user.id)) || [];
  const items = [...new Map([...pub, ...mine].map((i) => [i.id, i])).values()]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 200);
  if (!items.length) return json({ items: [] });

  const scores = must(await db.from("quiz_library_scores").select("library_id, user_id, best_pct").in("library_id", items.map((i) => i.id))) || [];
  const owners = await pseudosFor(items.map((i) => i.owner_id));
  return json({
    items: items.map((i) => {
      const sc = scores.filter((s) => s.library_id === i.id);
      const best = sc.find((s) => s.user_id === user.id);
      return {
        id: i.id,
        title: i.title,
        project: i.project,
        specialty: i.specialty,
        difficulty: i.difficulty,
        visibility: i.visibility,
        questionCount: i.question_count,
        createdAt: i.created_at,
        isOwner: i.owner_id === user.id,
        owner: owners.get(i.owner_id) || "Joueur",
        players: sc.length,
        myBest: best ? best.best_pct : null,
      };
    }),
  });
});

// Ajouter un projet : le quiz est généré UNE fois et figé, le zip n'est pas conservé.
export const POST = apiRoute(async ({ req, user }) => {
  const db = admin();
  await requireProfile(user.id);
  const form = await req.formData();
  const file = readZipUpload(form);
  const options = readQuizOptions(form);

  const visibility = String(form.get("visibility")) === "public" ? "public" : "private";
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const recent = must(await db.from("quiz_library").select("id").eq("owner_id", user.id).gte("created_at", since));
  if (recent.length >= MAX_LIBRARY_PER_DAY) {
    throw new HttpError(429, `Limite atteinte : ${MAX_LIBRARY_PER_DAY} projets ajoutés par jour. Réessaie demain.`);
  }

  // Stock : on génère plus de questions que ce qu'on en joue à chaque partie (×1, ×2 ou ×3, 30 au maximum).
  const stock = Math.min(3, Math.max(1, parseInt(form.get("stock"), 10) || 3));
  const { count: perPlay, ...quizOptions } = options;
  const quiz = await generateBank({
    buffer: Buffer.from(await file.arrayBuffer()),
    projectName: file.name.replace(/\.zip$/i, ""),
    bankCount: perPlay * stock,
    ...quizOptions,
  });
  const title = String(form.get("title") || "").replace(/\s+/g, " ").trim().slice(0, 80) || quiz.projectName.slice(0, 80);

  const row = must(
    await db
      .from("quiz_library")
      .insert({
        owner_id: user.id,
        title,
        project: quiz.projectName,
        resume: quiz.resume || null,
        specialty: options.specialty,
        difficulty: options.difficulty,
        visibility,
        question_count: Math.min(perPlay, quiz.questions.length),
        questions: quiz.questions,
      })
      .select("id")
      .single()
  );
  return json({ id: row.id });
});

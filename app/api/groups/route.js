import { admin } from "../../../lib/admin";
import { generateQuiz, readZipUpload, readQuizOptions } from "../../../lib/generate";
import { loadItem, drawIndices } from "../../../lib/library";
import {
  apiRoute, HttpError, json, must, cleanPseudo, intInRange, isEnded, memberStatus, makeCode, MAX_GROUPS_PER_DAY,
} from "../../../lib/groups";

export const runtime = "nodejs";
export const maxDuration = 60;

// Créer un groupe : le chef envoie le zip et les réglages, le quiz est généré UNE fois pour tout le monde.
export const POST = apiRoute(async ({ req, user }) => {
  const db = admin();
  const form = await req.formData();
  const libraryId = String(form.get("library_id") || "");
  const fromLibrary = libraryId ? await loadItem(libraryId, user.id) : null; // projet public, ou à moi
  const file = fromLibrary ? null : readZipUpload(form);
  const options = fromLibrary ? { specialty: fromLibrary.specialty, difficulty: fromLibrary.difficulty } : readQuizOptions(form);

  const name = String(form.get("name") || "").replace(/\s+/g, " ").trim().slice(0, 60) || "Mon groupe";
  const pseudo = cleanPseudo(form.get("pseudo"));
  if (pseudo.length < 2) throw new HttpError(400, "Choisis un pseudo (2 caractères minimum).");

  const maxPlayers = intInRange(form.get("max_players"), 2, 30, 8);
  const secondsRaw = parseInt(form.get("seconds"), 10);
  const seconds = !Number.isFinite(secondsRaw) || secondsRaw <= 0 ? null : Math.min(900, Math.max(10, secondsRaw));
  const hours = intInRange(form.get("hours"), 1, 168, 24);
  const sync = String(form.get("sync")) === "true"; // tout le monde avance ensemble

  // Protège tes quotas d'IA : un nombre limité de groupes créés par personne et par jour.
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const recent = must(await db.from("quiz_groups").select("id").eq("owner_id", user.id).gte("created_at", since));
  if (recent.length >= MAX_GROUPS_PER_DAY) {
    throw new HttpError(429, `Limite atteinte : ${MAX_GROUPS_PER_DAY} groupes créés par jour. Réessaie demain.`);
  }

  const quiz = fromLibrary
    ? { // quiz déjà généré : pas d'appel à l'IA ; on tire des questions au hasard dans le stock
        projectName: fromLibrary.project,
        questions: drawIndices(fromLibrary.questions.length, fromLibrary.question_count).map((i) => fromLibrary.questions[i]),
      }
    : await generateQuiz({
        buffer: Buffer.from(await file.arrayBuffer()),
        projectName: file.name.replace(/\.zip$/i, ""),
        ...options,
      });

  const row = {
    owner_id: user.id,
    name,
    project: quiz.projectName,
    specialty: options.specialty,
    difficulty: options.difficulty,
    max_players: maxPlayers,
    seconds_per_question: seconds,
    closes_at: new Date(Date.now() + hours * 3600 * 1000).toISOString(),
    questions: quiz.questions,
    sync,
    sync_index: 0,
  };

  // Le code est tiré au hasard : on réessaie si par malchance il existe déjà.
  let group = null;
  for (let attempt = 0; attempt < 5 && !group; attempt++) {
    const { data, error } = await db.from("quiz_groups").insert({ ...row, code: makeCode() }).select("id, code").single();
    if (!error) group = data;
    else if (error.code !== "23505") throw new Error(error.message);
  }
  if (!group) throw new Error("Impossible de générer un code de groupe, réessaie.");

  must(await db.from("quiz_group_members").insert({ group_id: group.id, user_id: user.id, pseudo }));
  return json({ id: group.id, code: group.code });
});

// Mes groupes.
export const GET = apiRoute(async ({ user }) => {
  const db = admin();
  const mine = must(await db.from("quiz_group_members").select("group_id").eq("user_id", user.id));
  if (!mine.length) return json({ groups: [] });

  const ids = mine.map((m) => m.group_id);
  const groups = must(
    await db
      .from("quiz_groups")
      .select("id, code, name, project, owner_id, max_players, closes_at, closed_at, created_at")
      .in("id", ids)
      .order("created_at", { ascending: false })
  );
  const members = must(
    await db.from("quiz_group_members").select("group_id, user_id, started_at, finished_at").in("group_id", ids)
  );

  return json({
    groups: groups.map((g) => {
      const ms = members.filter((m) => m.group_id === g.id);
      const me = ms.find((m) => m.user_id === user.id);
      return {
        id: g.id,
        code: g.code,
        name: g.name,
        project: g.project,
        isOwner: g.owner_id === user.id,
        ended: isEnded(g, ms),
        closesAt: g.closes_at,
        players: ms.length,
        maxPlayers: g.max_players,
        myStatus: me ? memberStatus(me) : "not_started",
      };
    }),
  });
});

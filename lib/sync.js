// Mode « tout le monde avance ensemble » (serveur uniquement).
// La question en cours est celle du GROUPE (sync_index). On passe à la suivante quand tout le monde a répondu,
// quand le temps est écoulé (les absents ont 0), ou quand le chef force le passage.
// L'avancement est calculé à la demande (à chaque requête) : aucun processus en arrière-plan.
import { admin } from "./admin";
import { GRACE_MS, must, loadGroup } from "./groups";

export const answeredIdx = (m, idx) => (m.answers || []).some((a) => a.index === idx);

export function syncQuestionEnd(group) {
  const secs = group.seconds_per_question;
  if (!secs || !group.sync_question_started_at) return null;
  return new Date(group.sync_question_started_at).getTime() + secs * 1000;
}

export function syncSecondsLeft(group, now = Date.now()) {
  const end = syncQuestionEnd(group);
  return end === null ? null : Math.max(0, Math.ceil((end - now) / 1000));
}

// Calcul pur : jusqu'où le groupe doit avancer maintenant ?
export function computeSyncAdvance(group, members, now = Date.now(), force = false) {
  const total = group.questions.length;
  const secs = group.seconds_per_question;
  let idx = group.sync_index;
  let qstart = new Date(group.sync_question_started_at).getTime();
  const fills = [];
  let forced = force;

  while (idx < total) {
    const all = members.every((m) => answeredIdx(m, idx));
    const deadline = secs ? qstart + secs * 1000 : null;
    const timedOut = deadline !== null && now > deadline + GRACE_MS;
    if (!all && !timedOut && !forced) break;

    let end = now;
    if (all) {
      const times = members.map((m) => new Date((m.answers || []).find((a) => a.index === idx)?.at || now).getTime());
      end = Math.max(...times);
    } else if (timedOut) {
      end = deadline;
    }
    fills.push(idx);
    idx += 1;
    qstart = end;
    forced = false;
  }
  return { syncIndex: idx, qstart, fills, changed: fills.length > 0, finished: idx >= total };
}

// Ajoute les « temps écoulé » manquants à un joueur (avec réessai si sa ligne change en même temps).
async function fillMember(groupId, userId, fills, finishedIso, secs) {
  const db = admin();
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = must(await db.from("quiz_group_members").select("*").eq("group_id", groupId).eq("user_id", userId).maybeSingle());
    if (!row) return null;
    const answers = [...(row.answers || [])];
    const nowIso = new Date().toISOString();
    for (const index of fills) {
      if (!answers.some((a) => a.index === index)) {
        answers.push({ index, score: 0, verdict: "timeout", answer: "", time_ms: secs ? secs * 1000 : 0, at: nowIso });
      }
    }
    const finished_at = finishedIso || row.finished_at;
    if (answers.length === (row.answers || []).length && finished_at === row.finished_at) return row;
    const rows = must(
      await db
        .from("quiz_group_members")
        .update({ answers, current_index: answers.length, finished_at })
        .eq("group_id", groupId)
        .eq("user_id", userId)
        .eq("current_index", row.current_index)
        .select("*")
    );
    if (rows?.length) return rows[0];
  }
  throw new Error("Mise à jour du joueur impossible, réessaie.");
}

// Fait avancer le groupe si nécessaire et enregistre. Renvoie l'état (group, members) à jour.
export async function syncAdvance(group, members, { now = Date.now(), force = false } = {}) {
  if (!group.sync || !group.launched_at) return { group, members, changed: false };
  let forceNow = force;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = computeSyncAdvance(group, members, now, forceNow);
    if (!r.changed) return { group, members, changed: false };

    const patch = { sync_index: r.syncIndex, sync_question_started_at: new Date(r.qstart).toISOString() };
    const rows = must(
      await admin().from("quiz_groups").update(patch).eq("id", group.id).eq("sync_index", group.sync_index).select("id")
    );
    if (!rows?.length) {
      // Un autre appel vient d'avancer le groupe : on repart de l'état enregistré.
      const fresh = await loadGroup(group.id);
      group = fresh.group;
      members = fresh.members;
      forceNow = false;
      continue;
    }
    const finishedIso = r.finished ? patch.sync_question_started_at : null;
    const updated = [];
    for (const m of members) {
      updated.push((await fillMember(group.id, m.user_id, r.fills, finishedIso, group.seconds_per_question)) || m);
    }
    return { group: { ...group, ...patch }, members: updated, changed: true };
  }
  const fresh = await loadGroup(group.id);
  return { group: fresh.group, members: fresh.members, changed: false };
}

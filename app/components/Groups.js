"use client";

// Parties de groupe : le chef crée la partie (zip + réglages), les membres jouent le même quiz,
// le classement et la correction n'apparaissent qu'à la fin. Toute la logique sensible est sur le serveur.

import { useCallback, useEffect, useRef, useState } from "react";
import CodeBlocks from "./CodeBlocks";
import useApi from "./useApi";
import {
  SPECIALTIES, DIFFICULTIES, MODES, PROVIDERS, COUNTS,
  MAX_PLAYER_OPTIONS, TIMER_OPTIONS, DURATION_OPTIONS,
} from "./options";

const MAX_ZIP_MB = 4;

// ---------- Petits utilitaires d'affichage ----------

export const fmtDate = (iso) => new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
const fmtClock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
const fmtMs = (ms) => fmtClock(Math.round(ms / 1000));
const medal = (rank) => (rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : rank);

function fmtRemaining(iso) {
  const min = Math.floor((new Date(iso).getTime() - Date.now()) / 60000);
  if (min <= 0) return "terminée";
  if (min < 60) return `il reste ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `il reste ${h} h ${String(min % 60).padStart(2, "0")}`;
  return `il reste ${Math.floor(h / 24)} jours`;
}

function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  return `${(bytes / 1024 / 1024).toFixed(1)} Mo`;
}

const STATUS_LABEL = { not_started: "N'a pas commencé", in_progress: "En cours", finished: "A terminé" };
const STATUS_CHIP = { not_started: "", in_progress: "warn", finished: "good" };

export function Loading({ children }) {
  return (
    <div className="card loading">
      <div className="spinner" />
      {children}
    </div>
  );
}

// ---------- Composant principal ----------

export default function Groups({ getAuthHeaders, onUnauthorized, defaultPseudo, initialCode, onCodeUsed, preset, onPresetUsed }) {
  const [view, setView] = useState(preset ? "create" : initialCode ? "join" : "list"); // list | join | create | room | play
  const [groupId, setGroupId] = useState(null);
  const [playData, setPlayData] = useState(null);
  const [flash, setFlash] = useState("");

  const api = useApi(getAuthHeaders, onUnauthorized);

  useEffect(() => {
    if (initialCode) onCodeUsed?.(); // le lien d'invitation a été lu : on nettoie l'adresse
    if (preset) onPresetUsed?.();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [fromLibrary] = useState(preset || null); // projet de la bibliothèque choisi pour ce groupe

  function openRoom(id, message = "") {
    setGroupId(id);
    setFlash(message);
    setView("room");
  }

  return (
    <>
      {view === "list" && (
        <GroupList api={api} onOpen={(id) => openRoom(id)} onCreate={() => setView("create")} onJoin={() => setView("join")} />
      )}
      {view === "join" && (
        <JoinForm
          api={api}
          defaultPseudo={defaultPseudo}
          initialCode={initialCode}
          onJoined={(id) => openRoom(id)}
          onBack={() => setView("list")}
        />
      )}
      {view === "create" && (
        <CreateForm api={api} defaultPseudo={defaultPseudo} library={fromLibrary} onCreated={(id) => openRoom(id)} onBack={() => setView("list")} />
      )}
      {view === "room" && (
        <Room
          api={api}
          groupId={groupId}
          flash={flash}
          onBack={() => setView("list")}
          onPlay={(data) => {
            setPlayData(data);
            setView("play");
          }}
          onDeleted={() => setView("list")}
        />
      )}
      {view === "play" && (
        <Play
          api={api}
          answerPath={`/api/groups/${groupId}/answer`}
          first={playData}
          onDone={(message) => openRoom(groupId, message || "Quiz terminé ! Ton score restera caché jusqu'à la fin de la partie.")}
          onLeave={() => openRoom(groupId, "Le chrono continue : reprends le quiz dès que possible.")}
        />
      )}
    </>
  );
}

// ---------- Liste de mes groupes ----------

function GroupList({ api, onOpen, onCreate, onJoin }) {
  const [groups, setGroups] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let stop = false;
    async function load() {
      const r = await api("/api/groups");
      if (stop) return;
      if (r.ok) {
        setGroups(r.data.groups);
        setError("");
      } else {
        setError(r.data.error || `Erreur ${r.status}`);
      }
    }
    load();
    const t = setInterval(load, 15000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [api]);

  const statusText = (g) =>
    g.ended ? "classement disponible" : g.myStatus === "not_started" ? "à jouer" : g.myStatus === "in_progress" ? "quiz en cours" : "tu as terminé";

  return (
    <>
      <div className="row-actions">
        <button onClick={onCreate}>Créer un groupe</button>
        <button className="ghost" onClick={onJoin}>Rejoindre avec un code</button>
      </div>
      {error && <div className="error">{error}</div>}
      {groups === null && !error && <Loading />}
      {groups && groups.length === 0 && (
        <div className="card">
          <p className="muted">Tu n'as encore aucun groupe. Crée-en un, ou rejoins celui d'un pote avec son code.</p>
        </div>
      )}
      {groups &&
        groups.map((g) => (
          <button key={g.id} className="gcard" onClick={() => onOpen(g.id)}>
            <div className="top">
              <span>{g.name}</span>
              <span className={`chip ${g.ended ? "" : "info"}`}>{g.ended ? "Terminée" : `Ouverte · ${fmtRemaining(g.closesAt)}`}</span>
            </div>
            <div className="sub">
              {g.project} · {g.players}/{g.maxPlayers} joueurs · {g.isOwner ? "tu es le chef · " : ""}
              {statusText(g)}
            </div>
          </button>
        ))}
    </>
  );
}

// ---------- Rejoindre ----------

function JoinForm({ api, defaultPseudo, initialCode, onJoined, onBack }) {
  const [code, setCode] = useState((initialCode || "").toUpperCase());
  const [pseudo, setPseudo] = useState(defaultPseudo || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await api("/api/groups/join", { method: "POST", json: { code, pseudo } });
    setBusy(false);
    if (r.ok) onJoined(r.data.id);
    else setError(r.data.error || `Erreur ${r.status}`);
  }

  return (
    <>
      <button className="ghost small" onClick={onBack}>← Mes groupes</button>
      <div className="card" style={{ marginTop: 12 }}>
        <h2 className="auth-title">Rejoindre un groupe</h2>
        {error && <div className="error">{error}</div>}
        <form className="auth" onSubmit={submit}>
          <label className="field">
            Code du groupe
            <input
              type="text"
              required
              autoComplete="off"
              maxLength={12}
              className="codeinput"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
            />
          </label>
          <label className="field">
            Ton pseudo (visible par les autres, 2 à 24 caractères)
            <input type="text" required minLength={2} maxLength={24} value={pseudo} onChange={(e) => setPseudo(e.target.value)} />
          </label>
          <button type="submit" className="full" disabled={busy}>
            {busy ? "Patiente…" : "Rejoindre"}
          </button>
        </form>
      </div>
    </>
  );
}

// ---------- Créer un groupe ----------

function CreateForm({ api, defaultPseudo, library, onCreated, onBack }) {
  const [file, setFile] = useState(null);
  const [f, setF] = useState({
    name: "",
    pseudo: defaultPseudo || "",
    max_players: 8,
    seconds: 120,
    hours: 24,
    count: 8,
    difficulty: "intermediaire",
    mode: "mixte",
    specialty: "slam",
    provider: "auto",
    sync: false,
  });
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  const set = (key) => (e) => setF({ ...f, [key]: e.target.value });
  const setNum = (key) => (e) => setF({ ...f, [key]: Number(e.target.value) });

  function pickFile(picked) {
    setError("");
    if (!picked) return;
    if (!picked.name.toLowerCase().endsWith(".zip")) return setError("Le fichier doit être un .zip.");
    if (picked.size > MAX_ZIP_MB * 1024 * 1024) {
      return setError(`Zip trop gros (${formatSize(picked.size)}). Maximum ${MAX_ZIP_MB} Mo : retire node_modules, build, .git avant de zipper.`);
    }
    setFile(picked);
  }

  async function submit(e) {
    e.preventDefault();
    if (!file && !library) return setError("Choisis le .zip du projet.");
    setBusy(true);
    setError("");
    const fd = new FormData();
    if (library) fd.append("library_id", library.id);
    else fd.append("zip", file);
    Object.entries(f).forEach(([k, v]) => fd.append(k, String(v)));
    const r = await api("/api/groups", { method: "POST", form: fd });
    setBusy(false);
    if (r.ok) onCreated(r.data.id);
    else if (r.status === 413) setError(`Zip trop gros pour l'hébergeur (max ~${MAX_ZIP_MB} Mo).`);
    else setError(r.data.error || `Erreur ${r.status}`);
  }

  if (busy) {
    return (
      <Loading>
        <p><strong>Création du groupe…</strong></p>
        <p>Lecture du zip et génération du quiz pour tout le monde. Ça peut prendre 10 à 40 secondes.</p>
      </Loading>
    );
  }

  return (
    <>
      <button className="ghost small" onClick={onBack}>← Mes groupes</button>
      <form className="card" style={{ marginTop: 12 }} onSubmit={submit}>
        <h2 className="auth-title">Créer un groupe</h2>
        {error && <div className="error">{error}</div>}

        {library ? (
          <div className="info">Projet de la bibliothèque : <strong>{library.title}</strong>. Le quiz existe déjà, il sera joué tel quel par le groupe.</div>
        ) : (
        <div
          className={`drop ${dragOver ? "over" : ""}`}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); pickFile(e.dataTransfer.files?.[0]); }}
        >
          <div className="big">📦</div>
          {file ? (
            <>
              <div className="name">{file.name}</div>
              <div className="hint">{formatSize(file.size)} — clique pour changer</div>
            </>
          ) : (
            <>
              <div className="name">Le projet sur lequel tout le groupe sera interrogé</div>
              <div className="hint">glisse un .zip ici ou clique (max {MAX_ZIP_MB} Mo, sans node_modules)</div>
            </>
          )}
          <input ref={inputRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => pickFile(e.target.files?.[0])} />
        </div>
        )}

        <div className="grid">
          <label className="field">
            Nom du groupe
            <input type="text" maxLength={60} placeholder="Ex. Classe SIO2" value={f.name} onChange={set("name")} />
          </label>
          <label className="field">
            Ton pseudo
            <input type="text" required minLength={2} maxLength={24} value={f.pseudo} onChange={set("pseudo")} />
          </label>
          <label className="field">
            Joueurs maximum
            <select value={f.max_players} onChange={setNum("max_players")}>
              {MAX_PLAYER_OPTIONS.map((n) => <option key={n} value={n}>{n} joueurs</option>)}
            </select>
          </label>
          <label className="field">
            Temps pour répondre à chaque question
            <select value={f.seconds} onChange={setNum("seconds")}>
              {TIMER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          <label className="field">
            La partie reste ouverte pendant
            <select value={f.hours} onChange={setNum("hours")}>
              {DURATION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>
          {!library && (
            <>
              <label className="field">
                Nombre de questions
                <select value={f.count} onChange={setNum("count")}>
                  {COUNTS.map((n) => <option key={n} value={n}>{n} questions</option>)}
                </select>
              </label>
              <label className="field">
                Spécialité
                <select value={f.specialty} onChange={set("specialty")}>
                  {SPECIALTIES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </select>
              </label>
              <label className="field">
                Difficulté
                <select value={f.difficulty} onChange={set("difficulty")}>
                  {DIFFICULTIES.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
              </label>
              <label className="field">
                Type de questions
                <select value={f.mode} onChange={set("mode")}>
                  {MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </label>
              <label className="field">
                IA
                <select value={f.provider} onChange={set("provider")}>
                  {PROVIDERS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                </select>
              </label>
            </>
          )}
        </div>

        <label className="check">
          <input type="checkbox" checked={f.sync} onChange={(e) => setF({ ...f, sync: e.target.checked })} />
          <span>
            <strong>Tout le monde avance ensemble</strong>
            <span className="muted small">
              {" "}— tu lances la partie quand tout le monde est là ; on passe à la question suivante quand tous ont répondu
              (ou quand le temps est écoulé : les absents ont 0). Personne ne peut rejoindre après le lancement.
            </span>
          </span>
        </label>

        <p className="muted small" style={{ marginTop: 14 }}>
          Le classement n'est visible qu'à la fin : quand tu clôtures la partie, quand le temps d'ouverture est écoulé,
          ou quand le groupe est complet et que tout le monde a terminé (en mode « ensemble » : à la dernière question). Chacun n'a qu'une seule tentative.
        </p>

        <button type="submit" className="full" disabled={!file && !library}>Créer le groupe</button>
      </form>
    </>
  );
}

// ---------- Salle du groupe ----------

function Room({ api, groupId, flash, onBack, onPlay, onDeleted }) {
  const [g, setG] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");

  const load = useCallback(async () => {
    const r = await api(`/api/groups/${groupId}`);
    if (r.ok) {
      setG(r.data);
      setError("");
    } else {
      setError(r.data.error || `Erreur ${r.status}`);
    }
  }, [api, groupId]);

  // Plus rapide quand on attend le lancement ou qu'une partie synchronisée est en cours.
  const pollMs = g?.sync && !g.ended ? (g.launched ? 1500 : 3000) : 8000;
  useEffect(() => {
    load();
    const t = setInterval(load, pollMs);
    return () => clearInterval(t);
  }, [load, pollMs]);

  async function launch() {
    setBusy(true);
    setError("");
    const r = await api(`/api/groups/${groupId}/launch`, { method: "POST" });
    setBusy(false);
    if (!r.ok) setError(r.data.error || `Erreur ${r.status}`);
    load();
  }

  async function skip() {
    if (g.live && g.live.answeredCount < g.live.memberCount && !window.confirm("Passer à la question suivante ? Ceux qui n'ont pas répondu auront 0 à cette question.")) return;
    const r = await api(`/api/groups/${groupId}/skip`, { method: "POST" });
    if (!r.ok) setError(r.data.error || `Erreur ${r.status}`);
    load();
  }

  async function start() {
    setBusy(true);
    setError("");
    const r = await api(`/api/groups/${groupId}/start`, { method: "POST" });
    setBusy(false);
    if (r.ok && r.data.question) return onPlay(r.data);
    if (!r.ok) setError(r.data.error || `Erreur ${r.status}`);
    load();
  }

  async function closeGame() {
    if (!window.confirm("Clôturer la partie maintenant ? Le classement deviendra visible pour tout le monde et plus personne ne pourra jouer.")) return;
    const r = await api(`/api/groups/${groupId}/close`, { method: "POST" });
    if (!r.ok) setError(r.data.error || `Erreur ${r.status}`);
    load();
  }

  async function deleteGroup() {
    if (!window.confirm("Supprimer définitivement ce groupe et tous ses résultats ?")) return;
    const r = await api(`/api/groups/${groupId}`, { method: "DELETE" });
    if (r.ok) onDeleted();
    else setError(r.data.error || `Erreur ${r.status}`);
  }

  async function copy(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      setCopied("Copie impossible : sélectionne le texte à la main");
    }
    setTimeout(() => setCopied(""), 2500);
  }

  if (!g) {
    return (
      <>
        <button className="ghost small" onClick={onBack}>← Mes groupes</button>
        <div style={{ marginTop: 12 }}>{error ? <div className="error">{error}</div> : <Loading />}</div>
      </>
    );
  }

  const link = `${window.location.origin}/?rejoindre=${g.code}`;

  return (
    <>
      <button className="ghost small" onClick={onBack}>← Mes groupes</button>
      {flash && <div className="info" style={{ marginTop: 12 }}>{flash}</div>}
      {error && <div className="error" style={{ marginTop: 12 }}>{error}</div>}

      <div className="card" style={{ marginTop: 12 }}>
        <div className="room-head">
          <h2>{g.name}</h2>
          <span className={`chip ${g.ended ? "" : "info"}`}>{g.ended ? "Terminée" : `Ouverte · ${fmtRemaining(g.closesAt)}`}</span>
        </div>
        <p className="muted small">
          {g.project} · {g.totalQuestions} questions ·{" "}
          {g.secondsPerQuestion ? `${fmtClock(g.secondsPerQuestion)} par question` : "sans limite de temps"} · {g.members.length}/{g.maxPlayers} joueurs
          {!g.ended && ` · fin le ${fmtDate(g.closesAt)}`}
        </p>

        {!g.ended && (
          <div className="codebox">
            <span className="code">{g.code}</span>
            <button className="ghost small" onClick={() => copy(g.code, "Code copié")}>Copier le code</button>
            <button className="ghost small" onClick={() => copy(link, "Lien copié")}>Copier le lien d'invitation</button>
            {copied && <span className="muted small">{copied}</span>}
          </div>
        )}

        {g.sync && !g.ended && (
          <p className="muted small">Mode « tout le monde avance ensemble » : le chef lance la partie, puis on avance question par question.</p>
        )}

        <ul className="members">
          {g.members.map((m) => (
            <li key={m.pseudo}>
              <span>
                {m.isOwner && "👑 "}
                {m.pseudo}
                {m.isMe && <span className="muted"> (toi)</span>}
              </span>
              {g.sync && !g.ended ? (
                g.launched ? (
                  <span className={`chip ${m.answered ? "good" : "warn"}`}>{m.answered ? "A répondu" : "Réfléchit…"}</span>
                ) : (
                  <span className="chip info">Dans la salle</span>
                )
              ) : (
                <span className={`chip ${STATUS_CHIP[m.status]}`}>{STATUS_LABEL[m.status]}</span>
              )}
            </li>
          ))}
        </ul>

        {g.sync && !g.ended && !g.launched && (
          g.isOwner ? (
            <>
              <p className="muted small" style={{ marginTop: 16 }}>
                Partage le code, attends que tout le monde soit dans la salle, puis lance. Après le lancement, plus personne ne peut rejoindre.
              </p>
              <button className="full" disabled={busy || g.members.length < 2} onClick={launch}>
                {g.members.length < 2 ? "Attends au moins un autre joueur" : busy ? "Patiente…" : `Lancer la partie (${g.members.length} joueurs)`}
              </button>
            </>
          ) : (
            <div className="info" style={{ marginTop: 16, marginBottom: 0 }}>En attente du lancement par le chef… (cette page se met à jour toute seule)</div>
          )
        )}

        {!g.sync && !g.ended && g.me.status === "not_started" && (
          <>
            <p className="muted small" style={{ marginTop: 16 }}>
              Une seule tentative. {g.secondsPerQuestion ? "Le chrono de chaque question démarre dès que tu commences et continue même si tu quittes la page. " : ""}
              Tu ne verras ni ton score ni celui des autres avant la fin de la partie.
            </p>
            <button className="full" disabled={busy} onClick={start}>{busy ? "Patiente…" : "Commencer le quiz"}</button>
          </>
        )}
        {!g.sync && !g.ended && g.me.status === "in_progress" && (
          <button className="full" style={{ marginTop: 16 }} disabled={busy} onClick={start}>{busy ? "Patiente…" : "Reprendre le quiz"}</button>
        )}
        {!g.sync && !g.ended && g.me.status === "finished" && (
          <div className="info" style={{ marginTop: 16, marginBottom: 0 }}>
            Tu as terminé ! Le classement et la correction apparaîtront à la fin de la partie : clôture par le chef, fin du temps d'ouverture,
            ou groupe complet dont tout le monde a fini.
          </div>
        )}

        {g.isOwner && (
          <div className="row-actions" style={{ marginTop: 16, marginBottom: 0 }}>
            {g.live && <button className="ghost small" onClick={skip}>Passer à la question suivante</button>}
            {!g.ended && <button className="ghost small" onClick={closeGame}>Clôturer la partie maintenant</button>}
            <button className="ghost small danger" onClick={deleteGroup}>Supprimer le groupe</button>
          </div>
        )}
      </div>

      {g.live && <SyncPlay key={g.live.index} api={api} groupId={groupId} live={g.live} onChanged={load} />}

      {g.ended && g.ranking && <Ranking ranking={g.ranking} />}
      {g.ended && g.correction && <Correction correction={g.correction} />}
    </>
  );
}

export function Ranking({ ranking, title = "Classement final", note = "En cas d'égalité de score, le temps de réponse total le plus court passe devant." }) {
  return (
    <div className="card ranking">
      <h3>{title}</h3>
      {ranking.map((r) => (
        <div key={`${r.rank}-${r.pseudo}`} className={`rk ${r.isMe ? "me" : ""}`}>
          <span className="pos">{medal(r.rank)}</span>
          <span className="who">
            {r.pseudo}
            {r.isMe && <span className="muted"> (toi)</span>}
            {!r.finished && <span className="chip warn" style={{ marginLeft: 8 }}>{r.answered === 0 ? "n'a pas joué" : "incomplet"}</span>}
          </span>
          <span className="pct">{r.pct}%</span>
          <span className="time">{r.answered ? fmtMs(r.timeMs) : "—"}</span>
        </div>
      ))}
      <p className="muted small" style={{ marginTop: 12 }}>{note}</p>
    </div>
  );
}

export function Correction({ correction }) {
  return (
    <div className="card detail">
      <h3>Correction</h3>
      {correction.map((q, i) => {
        const m = q.mine;
        const verdict = !m || m.verdict === "timeout" ? "incorrect" : m.verdict;
        return (
          <details className="q" key={i}>
            <summary>
              <span>{i + 1}. {q.question}</span>
              <span className={`score-chip ${verdict}`}>{m ? (m.verdict === "timeout" ? "temps écoulé" : `${m.score}/10`) : "sans réponse"}</span>
            </summary>
            <div className="body">
              {q.fichier && <p><strong>Fichier :</strong> {q.fichier}{q.ligne ? `:${q.ligne}` : ""}</p>}
              <CodeBlocks q={q} />
              <p><strong>Ta réponse :</strong> {m?.answer || "(aucune)"}</p>
              {q.type === "qcm" ? (
                <>
                  <p><strong>Bonne réponse :</strong> {q.options[q.bonne_reponse]}</p>
                  {q.explication && <p>{q.explication}</p>}
                </>
              ) : (
                <>
                  {m?.feedback && <p>{m.feedback}</p>}
                  <p><strong>Réponse attendue :</strong> {m?.reponse_ideale || q.reponse_attendue}</p>
                </>
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
}

// ---------- Jeu avec chrono ----------

export function Play({ api, answerPath, first, onDone, onLeave }) {
  const [q, setQ] = useState(first); // { question, index, total, secondsLeft, secondsPerQuestion }
  const [draft, setDraft] = useState("");
  const [selected, setSelected] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [deadline, setDeadline] = useState(() => (first.secondsLeft == null ? null : Date.now() + first.secondsLeft * 1000));
  const [now, setNow] = useState(Date.now());
  const busyRef = useRef(false);

  const question = q.question;
  const remaining = deadline == null ? null : Math.max(0, Math.ceil((deadline - now) / 1000));

  // Le temps affiché est indicatif : c'est le serveur qui décide si une réponse est arrivée à temps.
  useEffect(() => {
    if (deadline == null) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [deadline]);

  // Temps écoulé : on envoie ce qui est saisi (réessai toutes les 3 s si le réseau a échoué).
  useEffect(() => {
    if (remaining !== 0 || busyRef.current) return;
    const t = setTimeout(() => submit(true), error ? 3000 : 0);
    return () => clearTimeout(t);
  }, [remaining, q.index, error]); // eslint-disable-line react-hooks/exhaustive-deps

  function showQuestion(next) {
    setQ(next);
    setDraft("");
    setSelected(null);
    setDeadline(next.secondsLeft == null ? null : Date.now() + next.secondsLeft * 1000);
    setNow(Date.now());
  }

  async function submit(auto = false) {
    if (busyRef.current) return;
    if (!auto && remaining !== 0 && (question.type === "qcm" ? selected === null : !draft.trim())) return;

    busyRef.current = true;
    setSubmitting(true);
    setError("");
    const body = { index: q.index, ...(question.type === "qcm" ? { choice: selected } : { text: draft }) };
    const r = await api(answerPath, { method: "POST", json: body });
    busyRef.current = false;
    setSubmitting(false);

    if (!r.ok) {
      if (r.data.ended) return onDone("La partie est terminée.");
      if (r.data.finished) return onDone();
      setError(r.data.error || `Erreur ${r.status}`);
      return;
    }
    setNotice(r.data.timedOut ? "Temps écoulé : cette question compte 0." : "");
    if (r.data.finished) return onDone(r.data.timedOut ? "Temps écoulé : le quiz est terminé." : undefined);
    showQuestion(r.data.next);
  }

  const urgent = remaining !== null && remaining <= 10;
  const pct = q.secondsPerQuestion && remaining !== null ? (remaining / q.secondsPerQuestion) * 100 : 100;
  const canSubmit = remaining === 0 || (question.type === "qcm" ? selected !== null : draft.trim().length > 0);

  return (
    <div className="card">
      <div className="progress"><div style={{ width: `${(q.index / q.total) * 100}%` }} /></div>
      <div className="meta">
        <span>Question {q.index + 1} / {q.total}</span>
        <button className="linklike" onClick={onLeave}>{q.secondsPerQuestion ? "Quitter (le chrono continue)" : "Quitter"}</button>
      </div>

      {remaining !== null && (
        <div className={`timer ${urgent ? "urgent" : ""}`}>
          <div className="timer-top">
            <span>Temps restant</span>
            <strong>{fmtClock(remaining)}</strong>
          </div>
          <div className="timer-bar"><div style={{ width: `${pct}%` }} /></div>
        </div>
      )}

      {notice && <div className="error">{notice}</div>}

      <div className="badges">
        {question.fichier && <span className="badge">{question.fichier}{question.ligne ? `:${question.ligne}` : ""}</span>}
        <span className={`badge ${question.difficulte}`}>{question.difficulte}</span>
        <span className="badge">{question.type === "qcm" ? "QCM" : "réponse libre"}</span>
      </div>

      <CodeBlocks q={question} />
      <p className="question">{question.question}</p>

      {error && <div className="error">{error}</div>}

      {question.type === "qcm" ? (
        <div className="options">
          {question.options.map((opt, i) => (
            <button
              key={i}
              className={`option ${i === selected ? "selected" : ""}`}
              disabled={submitting}
              onClick={() => setSelected(i)}
            >
              {opt}
            </button>
          ))}
        </div>
      ) : (
        <textarea
          value={draft}
          disabled={submitting}
          placeholder="Explique avec tes mots, comme à l'oral…"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") submit();
          }}
        />
      )}

      <div className="actions">
        {question.type !== "qcm" && <span className="kbd">Ctrl + Entrée pour valider</span>}
        <button disabled={submitting || !canSubmit} onClick={() => submit()}>
          {submitting ? "Envoi…" : q.index + 1 >= q.total ? "Valider et terminer" : "Valider"}
        </button>
      </div>
    </div>
  );
}

// ---------- Jeu synchronisé : tout le monde sur la même question ----------

function SyncPlay({ api, groupId, live, onChanged }) {
  const question = live.question;
  const [draft, setDraft] = useState("");
  const [selected, setSelected] = useState(null);
  const [submitted, setSubmitted] = useState(live.iAnswered);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [deadline, setDeadline] = useState(() => (live.secondsLeft == null ? null : Date.now() + live.secondsLeft * 1000));
  const [now, setNow] = useState(Date.now());
  const busyRef = useRef(false);
  const autoRef = useRef(false);

  const answered = submitted || live.iAnswered;
  const remaining = deadline == null ? null : Math.max(0, Math.ceil((deadline - now) / 1000));

  // Resynchronise le chrono avec le serveur seulement si l'écart devient notable (évite les à-coups).
  useEffect(() => {
    if (live.secondsLeft == null) return;
    const target = Date.now() + live.secondsLeft * 1000;
    setDeadline((cur) => (cur == null || Math.abs(cur - target) > 2000 ? target : cur));
  }, [live.secondsLeft]);

  useEffect(() => {
    if (deadline == null) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [deadline]);

  async function submit() {
    if (busyRef.current || answered) return;
    busyRef.current = true;
    setSubmitting(true);
    setError("");
    const body = { index: live.index, ...(question.type === "qcm" ? { choice: selected } : { text: draft }) };
    const r = await api(`/api/groups/${groupId}/answer`, { method: "POST", json: body });
    busyRef.current = false;
    setSubmitting(false);
    if (r.ok && r.data.accepted) setSubmitted(true);
    else if (r.ok) setError("Trop tard : le groupe est déjà passé à la suite.");
    else if (r.status !== 409) setError(r.data.error || `Erreur ${r.status}`);
    onChanged();
  }

  // Temps écoulé : on envoie ce qui est saisi (sinon le serveur compte 0 tout seul).
  useEffect(() => {
    if (remaining !== 0 || answered || autoRef.current) return;
    const hasContent = question.type === "qcm" ? selected !== null : draft.trim().length > 0;
    if (!hasContent) return;
    autoRef.current = true;
    submit();
  }, [remaining]); // eslint-disable-line react-hooks/exhaustive-deps

  const urgent = remaining !== null && remaining <= 10;
  const pct = remaining !== null && live.secondsPerQuestion ? Math.min(100, (remaining / live.secondsPerQuestion) * 100) : 100;
  const canSubmit = question.type === "qcm" ? selected !== null : draft.trim().length > 0;

  return (
    <div className="card" style={{ marginTop: 12 }}>
      <div className="progress"><div style={{ width: `${(live.index / live.total) * 100}%` }} /></div>
      <div className="meta">
        <span>Question {live.index + 1} / {live.total}</span>
        <span>{live.answeredCount}/{live.memberCount} ont répondu</span>
      </div>

      {remaining !== null && (
        <div className={`timer ${urgent ? "urgent" : ""}`}>
          <div className="timer-top"><span>Temps restant</span><strong>{fmtClock(remaining)}</strong></div>
          <div className="timer-bar"><div style={{ width: `${pct}%` }} /></div>
        </div>
      )}

      <div className="badges">
        {question.fichier && <span className="badge">{question.fichier}{question.ligne ? `:${question.ligne}` : ""}</span>}
        <span className={`badge ${question.difficulte}`}>{question.difficulte}</span>
        <span className="badge">{question.type === "qcm" ? "QCM" : "réponse libre"}</span>
      </div>

      <CodeBlocks q={question} />
      <p className="question">{question.question}</p>

      {error && <div className="error">{error}</div>}

      {answered ? (
        <div className="info" style={{ marginBottom: 0 }}>
          Réponse envoyée ✔ En attente des autres ({live.answeredCount}/{live.memberCount})… la question suivante arrive toute seule.
        </div>
      ) : (
        <>
          {question.type === "qcm" ? (
            <div className="options">
              {question.options.map((opt, i) => (
                <button key={i} className={`option ${i === selected ? "selected" : ""}`} disabled={submitting} onClick={() => setSelected(i)}>
                  {opt}
                </button>
              ))}
            </div>
          ) : (
            <textarea
              value={draft}
              disabled={submitting}
              placeholder="Explique avec tes mots, comme à l'oral…"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && canSubmit) submit();
              }}
            />
          )}
          <div className="actions">
            {question.type !== "qcm" && <span className="kbd">Ctrl + Entrée pour valider</span>}
            <button disabled={submitting || !canSubmit} onClick={submit}>{submitting ? "Envoi…" : "Valider"}</button>
          </div>
        </>
      )}
    </div>
  );
}

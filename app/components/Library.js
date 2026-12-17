"use client";

// Bibliothèque de projets : quiz figés, publics ou privés, avec un classement par projet.
// Le zip n'est jamais conservé : seul le quiz généré l'est.

import { useEffect, useRef, useState } from "react";
import useApi from "./useApi";
import { Loading, Play, Ranking, Correction } from "./Groups";
import { SPECIALTIES, DIFFICULTIES, MODES, PROVIDERS, COUNTS } from "./options";

const MAX_ZIP_MB = 4;
const labelOf = (list, value) => list.find((o) => o.value === value)?.label || value;
const formatSize = (b) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} Ko` : `${(b / 1024 / 1024).toFixed(1)} Mo`);

export default function Library({ getAuthHeaders, onUnauthorized, defaultPseudo, onCreateGroup }) {
  const api = useApi(getAuthHeaders, onUnauthorized);
  const [view, setView] = useState("list"); // list | add | detail | play
  const [itemId, setItemId] = useState(null);
  const [playData, setPlayData] = useState(null);
  const [pseudo, setPseudo] = useState(undefined); // undefined = chargement, null = pas encore choisi
  const [flash, setFlash] = useState("");

  useEffect(() => {
    let stop = false;
    api("/api/profile").then((r) => {
      if (!stop) setPseudo(r.ok ? r.data.pseudo : null);
    });
    return () => {
      stop = true;
    };
  }, [api]);

  if (pseudo === undefined) return <Loading />;
  if (pseudo === null) return <PseudoForm api={api} defaultPseudo={defaultPseudo} onSaved={setPseudo} />;

  const open = (id, message = "") => {
    setItemId(id);
    setFlash(message);
    setView("detail");
  };

  return (
    <>
      {view === "list" && <ItemList api={api} pseudo={pseudo} onOpen={(id) => open(id)} onAdd={() => setView("add")} onPseudo={setPseudo} />}
      {view === "add" && <AddForm api={api} onAdded={(id) => open(id, "Projet ajouté à la bibliothèque.")} onBack={() => setView("list")} />}
      {view === "detail" && (
        <Detail
          api={api}
          id={itemId}
          flash={flash}
          onBack={() => setView("list")}
          onPlay={(data) => {
            setPlayData(data);
            setView("play");
          }}
          onCreateGroup={onCreateGroup}
          onDeleted={() => setView("list")}
        />
      )}
      {view === "play" && (
        <Play
          api={api}
          answerPath={`/api/library/${itemId}/answer`}
          first={playData}
          onDone={() => open(itemId, "Terminé ! Voici ton résultat et le classement du projet.")}
          onLeave={() => open(itemId, "Tu peux reprendre où tu t'es arrêté.")}
        />
      )}
    </>
  );
}

// ---------- Pseudo public ----------

function PseudoForm({ api, defaultPseudo, onSaved }) {
  const [value, setValue] = useState(defaultPseudo || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await api("/api/profile", { method: "POST", json: { pseudo: value } });
    setBusy(false);
    if (r.ok) onSaved(r.data.pseudo);
    else setError(r.data.error || `Erreur ${r.status}`);
  }

  return (
    <div className="card">
      <h2 className="auth-title">Choisis ton pseudo public</h2>
      <p className="muted small">C'est le nom affiché dans les classements de la bibliothèque. Ton e-mail n'est jamais montré aux autres.</p>
      {error && <div className="error">{error}</div>}
      <form className="auth" onSubmit={submit}>
        <label className="field">
          Pseudo (2 à 24 caractères)
          <input type="text" required minLength={2} maxLength={24} value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <button type="submit" className="full" disabled={busy}>{busy ? "Patiente…" : "Enregistrer"}</button>
      </form>
    </div>
  );
}

// ---------- Liste ----------

function ItemList({ api, pseudo, onOpen, onAdd, onPseudo }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all"); // all | mine
  const [search, setSearch] = useState("");

  useEffect(() => {
    let stop = false;
    async function load() {
      const r = await api("/api/library");
      if (stop) return;
      if (r.ok) setItems(r.data.items);
      else setError(r.data.error || `Erreur ${r.status}`);
    }
    load();
    return () => {
      stop = true;
    };
  }, [api]);

  async function changePseudo() {
    const v = window.prompt("Nouveau pseudo public (2 à 24 caractères) :", pseudo);
    if (!v || v === pseudo) return;
    const r = await api("/api/profile", { method: "POST", json: { pseudo: v } });
    if (r.ok) onPseudo(r.data.pseudo);
    else window.alert(r.data.error || `Erreur ${r.status}`);
  }

  const shown = (items || [])
    .filter((i) => filter === "all" || i.isOwner)
    .filter((i) => !search.trim() || `${i.title} ${i.project} ${i.owner}`.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <>
      <div className="row-actions">
        <button onClick={onAdd}>Ajouter un projet</button>
        <button className={`ghost ${filter === "all" ? "active-filter" : ""}`} onClick={() => setFilter("all")}>Tous</button>
        <button className={`ghost ${filter === "mine" ? "active-filter" : ""}`} onClick={() => setFilter("mine")}>Mes projets</button>
      </div>
      <input
        type="text"
        placeholder="Rechercher un projet ou un auteur…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        style={{ width: "100%", marginBottom: 14 }}
      />
      {error && <div className="error">{error}</div>}
      {items === null && !error && <Loading />}
      {items && shown.length === 0 && (
        <div className="card"><p className="muted">{items.length ? "Aucun projet ne correspond." : "La bibliothèque est vide. Ajoute le premier projet !"}</p></div>
      )}
      {shown.map((i) => (
        <button key={i.id} className="gcard" onClick={() => onOpen(i.id)}>
          <div className="top">
            <span>{i.title}</span>
            <span className={`chip ${i.visibility === "public" ? "info" : ""}`}>{i.visibility === "public" ? "Public" : "Privé"}</span>
          </div>
          <div className="sub">
            {i.questionCount} questions par partie · {labelOf(SPECIALTIES, i.specialty)} · {labelOf(DIFFICULTIES, i.difficulty)} · par {i.isOwner ? "toi" : i.owner} ·{" "}
            {i.players} joueur{i.players > 1 ? "s" : ""}
            {i.myBest !== null && ` · ton meilleur : ${i.myBest}%`}
          </div>
        </button>
      ))}
      <p className="muted small" style={{ marginTop: 16 }}>
        Ton pseudo public : <strong>{pseudo}</strong> · <button className="linklike" onClick={changePseudo}>changer</button>
      </p>
    </>
  );
}

// ---------- Ajouter ----------

function AddForm({ api, onAdded, onBack }) {
  const [file, setFile] = useState(null);
  const [f, setF] = useState({ title: "", visibility: "private", stock: 3, count: 8, difficulty: "intermediaire", mode: "mixte", specialty: "slam", provider: "auto" });
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  function pickFile(p) {
    setError("");
    if (!p) return;
    if (!p.name.toLowerCase().endsWith(".zip")) return setError("Le fichier doit être un .zip.");
    if (p.size > MAX_ZIP_MB * 1024 * 1024) return setError(`Zip trop gros (${formatSize(p.size)}). Maximum ${MAX_ZIP_MB} Mo : retire node_modules, build, .git avant de zipper.`);
    setFile(p);
  }

  async function submit(e) {
    e.preventDefault();
    if (!file) return setError("Choisis le .zip du projet.");
    setBusy(true);
    setError("");
    const fd = new FormData();
    fd.append("zip", file);
    Object.entries(f).forEach(([k, v]) => fd.append(k, String(v)));
    const r = await api("/api/library", { method: "POST", form: fd });
    setBusy(false);
    if (r.ok) onAdded(r.data.id);
    else if (r.status === 413) setError(`Zip trop gros pour l'hébergeur (max ~${MAX_ZIP_MB} Mo).`);
    else setError(r.data.error || `Erreur ${r.status}`);
  }

  if (busy) {
    return (
      <Loading>
        <p><strong>Ajout du projet…</strong></p>
        <p>Lecture du zip et génération du quiz et de son stock de questions. Ça peut prendre 20 à 50 secondes.</p>
      </Loading>
    );
  }

  return (
    <>
      <button className="ghost small" onClick={onBack}>← Bibliothèque</button>
      <form className="card" style={{ marginTop: 12 }} onSubmit={submit}>
        <h2 className="auth-title">Ajouter un projet</h2>
        {error && <div className="error">{error}</div>}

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
              <div className="name">Glisse un .zip ici ou clique</div>
              <div className="hint">max {MAX_ZIP_MB} Mo, sans node_modules</div>
            </>
          )}
          <input ref={inputRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => pickFile(e.target.files?.[0])} />
        </div>

        <div className="grid">
          <label className="field">
            Titre (facultatif)
            <input type="text" maxLength={80} placeholder="Nom du projet" value={f.title} onChange={set("title")} />
          </label>
          <label className="field">
            Nombre de questions
            <select value={f.count} onChange={(e) => setF({ ...f, count: Number(e.target.value) })}>
              {COUNTS.map((n) => <option key={n} value={n}>{n} questions</option>)}
            </select>
          </label>
          <label className="field">
            Stock de questions
            <select value={f.stock} onChange={(e) => setF({ ...f, stock: Number(e.target.value) })}>
              <option value={1}>Aucun (toujours les mêmes questions)</option>
              <option value={2}>Moyen : {Math.min(30, f.count * 2)} questions en stock</option>
              <option value={3}>Grand : {Math.min(30, f.count * 3)} questions en stock</option>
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
        </div>

        <label className="check">
          <input type="radio" name="vis" checked={f.visibility === "private"} onChange={() => setF({ ...f, visibility: "private" })} />
          <span><strong>Privé</strong><span className="muted small"> — visible par toi seul. Tu pourras le rendre public plus tard.</span></span>
        </label>
        <label className="check" style={{ marginTop: 8 }}>
          <input type="radio" name="vis" checked={f.visibility === "public"} onChange={() => setF({ ...f, visibility: "public" })} />
          <span>
            <strong>Public</strong>
            <span className="muted small"> — tous les inscrits peuvent jouer le quiz et apparaître au classement du projet.</span>
          </span>
        </label>
        {f.visibility === "public" && (
          <div className="info" style={{ marginTop: 10, marginBottom: 0 }}>
            Ton zip n'est pas conservé ni téléchargeable, mais les <strong>extraits de code cités dans les questions</strong> seront visibles par les joueurs.
            Ne publie pas un projet qui contient des mots de passe, des clés d'API ou des données personnelles.
          </div>
        )}

        <button type="submit" className="full" disabled={!file}>Ajouter à la bibliothèque</button>
      </form>
    </>
  );
}

// ---------- Détail d'un projet ----------

function Detail({ api, id, flash, onBack, onPlay, onCreateGroup, onDeleted }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const r = await api(`/api/library/${id}`);
    if (r.ok) setD(r.data);
    else setError(r.data.error || `Erreur ${r.status}`);
  }
  useEffect(() => {
    load();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function play() {
    setBusy(true);
    setError("");
    const r = await api(`/api/library/${id}/play`, { method: "POST" });
    setBusy(false);
    if (r.ok) onPlay(r.data);
    else setError(r.data.error || `Erreur ${r.status}`);
  }

  async function toggleVisibility() {
    const next = d.visibility === "public" ? "private" : "public";
    const msg =
      next === "public"
        ? "Rendre ce projet public ? Tous les inscrits pourront jouer le quiz (les extraits de code des questions seront visibles)."
        : "Repasser ce projet en privé ? Il disparaît de la bibliothèque des autres (le classement reste enregistré).";
    if (!window.confirm(msg)) return;
    const r = await api(`/api/library/${id}`, { method: "PATCH", json: { visibility: next } });
    if (!r.ok) setError(r.data.error || `Erreur ${r.status}`);
    load();
  }

  async function remove() {
    if (!window.confirm("Supprimer définitivement ce projet et son classement ?")) return;
    const r = await api(`/api/library/${id}`, { method: "DELETE" });
    if (r.ok) onDeleted();
    else setError(r.data.error || `Erreur ${r.status}`);
  }

  if (!d) {
    return (
      <>
        <button className="ghost small" onClick={onBack}>← Bibliothèque</button>
        <div style={{ marginTop: 12 }}>{error ? <div className="error">{error}</div> : <Loading />}</div>
      </>
    );
  }

  return (
    <>
      <button className="ghost small" onClick={onBack}>← Bibliothèque</button>
      {flash && <div className="info" style={{ marginTop: 12 }}>{flash}</div>}
      {error && <div className="error" style={{ marginTop: 12 }}>{error}</div>}

      <div className="card" style={{ marginTop: 12 }}>
        <div className="room-head">
          <h2>{d.title}</h2>
          <span className={`chip ${d.visibility === "public" ? "info" : ""}`}>{d.visibility === "public" ? "Public" : "Privé"}</span>
        </div>
        <p className="muted small">
          {d.project} · {d.questionCount} questions par partie{d.bankSize > d.questionCount ? ` (stock de ${d.bankSize})` : ""} · {labelOf(SPECIALTIES, d.specialty)} · {labelOf(DIFFICULTIES, d.difficulty)} · par {d.isOwner ? "toi" : d.owner}
        </p>
        {d.resume && <p className="muted">{d.resume}</p>}

        <div className="row-actions" style={{ marginTop: 14, marginBottom: 0 }}>
          <button disabled={busy} onClick={play}>{busy ? "Patiente…" : d.inProgress ? "Reprendre" : d.last ? "Rejouer" : "Jouer seul"}</button>
          <button className="ghost" onClick={() => onCreateGroup({ id: d.id, title: d.title })}>Créer un groupe avec ce projet</button>
        </div>
        <p className="muted small" style={{ marginTop: 12 }}>
          Les bonnes réponses ne sont montrées qu'à la fin de la tentative. Le classement garde le meilleur score (en %) de chaque joueur.
          {d.bankSize > d.questionCount && ` À chaque partie, tu reçois en priorité les questions que tu as vues le moins : tu en as vu ${d.seenCount} sur ${d.bankSize}.`}
        </p>

        {d.isOwner && (
          <div className="row-actions" style={{ marginTop: 12, marginBottom: 0 }}>
            <button className="ghost small" onClick={toggleVisibility}>{d.visibility === "public" ? "Repasser en privé" : "Rendre public"}</button>
            <button className="ghost small danger" onClick={remove}>Supprimer</button>
          </div>
        )}
      </div>

      {d.last && (
        <div className="card">
          <h3>Ta dernière tentative : {d.last.pct}%</h3>
          <p className="muted small">{d.last.score} / {(d.last.total || d.questionCount) * 10} points</p>
        </div>
      )}

      {d.ranking.length > 0 ? (
        <Ranking ranking={d.ranking} title="Classement du projet" note="Meilleur score de chaque joueur ; à égalité, le temps total le plus court passe devant." />
      ) : (
        <div className="card"><p className="muted">Personne n'a encore terminé ce quiz. Sois le premier au classement !</p></div>
      )}

      {d.last && <Correction correction={d.last.correction} />}
    </>
  );
}

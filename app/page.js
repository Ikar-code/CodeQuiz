"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";

const MAX_ZIP_MB = 4;

const DIFFICULTIES = [
  { value: "debutant", label: "Débutant" },
  { value: "intermediaire", label: "Intermédiaire" },
  { value: "expert", label: "Expert" },
];
const MODES = [
  { value: "mixte", label: "Mixte (QCM + ouvertes)" },
  { value: "qcm", label: "QCM uniquement" },
  { value: "ouverte", label: "Questions ouvertes" },
];
// La spécialité change le ton et les thèmes des questions (voir lib/prompts.js)
const SPECIALTIES = [
  { value: "slam", label: "BTS SIO — SLAM (développement)" },
  { value: "sisr", label: "BTS SIO — SISR (systèmes et réseaux)" },
  { value: "sio", label: "BTS SIO — tronc commun" },
  { value: "general", label: "Général (sans orientation)" },
];
const PROVIDERS = [
  { value: "auto", label: "Auto (Gemini puis Groq)" },
  { value: "gemini", label: "Gemini" },
  { value: "groq", label: "Groq" },
];
const COUNTS = [5, 8, 10, 12];

const VERDICT_LABEL = {
  correct: "Correct",
  partiel: "Partiellement juste",
  incorrect: "Incorrect",
};

const HISTORY_KEY = "codequiz-history";

function formatSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  return `${(bytes / 1024 / 1024).toFixed(1)} Mo`;
}

function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
  } catch {
    return [];
  }
}

function saveHistory(entry) {
  try {
    const list = [entry, ...loadHistory()].slice(0, 10);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
    return list;
  } catch {
    return [entry];
  }
}

function scoreColor(score) {
  return score >= 7 ? "var(--good)" : score >= 4 ? "var(--warn)" : "var(--bad)";
}

// Messages d'erreur Supabase Auth en français.
function authErrorText(err) {
  const msg = String(err?.message || "");
  if (/invalid login credentials/i.test(msg)) return "E-mail ou mot de passe incorrect.";
  if (/already registered|already been registered/i.test(msg)) return "Un compte existe déjà avec cet e-mail.";
  if (/email not confirmed/i.test(msg)) return "Confirme d'abord ton e-mail avec le lien reçu par mail.";
  if (/at least \d+ characters/i.test(msg)) return "Mot de passe trop court (8 caractères minimum).";
  if (err?.status === 429 || /rate limit/i.test(msg)) return "Trop de tentatives, réessaie dans quelques minutes.";
  if (/signups? not allowed/i.test(msg)) return "Les inscriptions sont fermées.";
  if (/invalid.*email|email.*invalid/i.test(msg)) return "Adresse e-mail invalide.";
  return msg || "Erreur de connexion.";
}

// Affiche l'extrait principal puis le code lié (fonctions définies ailleurs), pour répondre sans chercher dans les fichiers.
function CodeBlocks({ q }) {
  const blocks = [];
  if (q.extrait) blocks.push({ fichier: q.fichier, ligne: q.ligne, extrait: q.extrait, linked: false });
  (q.contexte || []).forEach((c) => blocks.push({ ...c, linked: true }));
  const labelled = blocks.some((b) => b.linked);

  return (
    <>
      {blocks.map((b, i) => (
        <div key={i}>
          {labelled && (
            <div className="code-label">
              {b.linked ? "Code lié" : "Code de la question"} · {b.fichier}
              {b.ligne ? `:${b.ligne}` : ""}
            </div>
          )}
          <pre className="code"><code>{b.extrait}</code></pre>
        </div>
      ))}
    </>
  );
}

export default function Home() {
  const [stage, setStage] = useState("upload"); // upload | loading | quiz | results
  const [file, setFile] = useState(null);
  const [settings, setSettings] = useState({
    count: 8,
    difficulty: "intermediaire",
    mode: "mixte",
    specialty: "slam",
    provider: "auto",
  });
  const [error, setError] = useState("");
  const [quiz, setQuiz] = useState(null);
  const [index, setIndex] = useState(0);
  const [results, setResults] = useState([]);
  const [draft, setDraft] = useState("");
  const [selected, setSelected] = useState(null);
  const [checking, setChecking] = useState(false);
  const [history, setHistory] = useState([]);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef(null);

  // Comptes (Supabase). Sans variables d'environnement, supabase est null : le site marche sans compte.
  const authOn = Boolean(supabase);
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(!supabase);
  const [authMode, setAuthMode] = useState("login"); // login | signup
  const [authForm, setAuthForm] = useState({ email: "", password: "" });
  const [authBusy, setAuthBusy] = useState(false);
  const [authInfo, setAuthInfo] = useState("");
  const [saveMsg, setSaveMsg] = useState(null);

  useEffect(() => {
    if (!supabase) {
      setHistory(loadHistory());
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  // Historique de la personne connectée (la sécurité RLS de la base ne renvoie que ses lignes).
  const userId = session?.user?.id;
  useEffect(() => {
    if (!supabase) return;
    if (!userId) {
      setHistory([]);
      return;
    }
    let cancelled = false;
    supabase
      .from("quiz_sessions")
      .select("created_at, project, pct, total_questions")
      .order("created_at", { ascending: false })
      .limit(10)
      .then(({ data }) => {
        if (cancelled || !data) return;
        setHistory(
          data.map((r) => ({ date: r.created_at, project: r.project, pct: r.pct, count: r.total_questions }))
        );
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Jeton de connexion envoyé aux routes /api (rafraîchi automatiquement s'il a expiré).
  async function getAuthHeaders() {
    if (!supabase) return {};
    const { data } = await supabase.auth.getSession();
    return data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {};
  }

  const current = quiz?.questions?.[index];
  const currentResult = results[index];

  function pickFile(f) {
    setError("");
    if (!f) return;
    if (!f.name.toLowerCase().endsWith(".zip")) {
      setError("Le fichier doit être un .zip.");
      return;
    }
    if (f.size > MAX_ZIP_MB * 1024 * 1024) {
      setError(`Zip trop gros (${formatSize(f.size)}). Maximum ${MAX_ZIP_MB} Mo : retire node_modules, build, .git avant de zipper.`);
      return;
    }
    setFile(f);
  }

  async function generate() {
    if (!file) return;
    setError("");
    setSaveMsg(null);
    setStage("loading");
    try {
      const fd = new FormData();
      fd.append("zip", file);
      fd.append("count", String(settings.count));
      fd.append("difficulty", settings.difficulty);
      fd.append("mode", settings.mode);
      fd.append("specialty", settings.specialty);
      fd.append("provider", settings.provider);

      const res = await fetch("/api/generate", { method: "POST", headers: await getAuthHeaders(), body: fd });
      if (res.status === 401 && supabase) await supabase.auth.signOut();
      if (res.status === 413) throw new Error(`Zip trop gros pour l'hébergeur (max ~${MAX_ZIP_MB} Mo).`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);

      setQuiz(data);
      setIndex(0);
      setResults([]);
      setDraft("");
      setSelected(null);
      setStage("quiz");
    } catch (e) {
      setError(e.message);
      setStage("upload");
    }
  }

  function storeResult(r) {
    setResults((prev) => {
      const next = [...prev];
      next[index] = r;
      return next;
    });
  }

  async function submit() {
    if (!current || currentResult || checking) return;

    if (current.type === "qcm") {
      if (selected === null) return;
      const ok = selected === current.bonne_reponse;
      storeResult({
        score: ok ? 10 : 0,
        verdict: ok ? "correct" : "incorrect",
        feedback: current.explication,
        userAnswer: current.options[selected],
        goodAnswer: current.options[current.bonne_reponse],
      });
      return;
    }

    if (!draft.trim()) return;
    setChecking(true);
    setError("");
    try {
      const res = await fetch("/api/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
        body: JSON.stringify({
          question: current.question,
          fichier: current.fichier,
          extrait: current.extrait,
          contexte: current.contexte,
          reponse_attendue: current.reponse_attendue,
          answer: draft,
          specialty: settings.specialty,
          provider: settings.provider,
        }),
      });
      if (res.status === 401 && supabase) await supabase.auth.signOut();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
      storeResult({ ...data, userAnswer: draft });
    } catch (e) {
      setError(e.message);
    } finally {
      setChecking(false);
    }
  }

  function next() {
    if (index + 1 >= quiz.questions.length) {
      const total = quiz.questions.length;
      const sum = results.reduce((a, r) => a + (r?.score || 0), 0);
      const pct = Math.round((sum / (total * 10)) * 100);
      const entry = { date: new Date().toISOString(), project: quiz.projectName, pct, count: total };

      if (supabase && session) {
        // Détail par question : permet plus tard de suivre la progression par fichier.
        const details = quiz.questions.map((q, i) => ({
          question: q.question,
          fichier: q.fichier,
          ligne: q.ligne,
          type: q.type,
          score: results[i]?.score ?? 0,
          verdict: results[i]?.verdict ?? "incorrect",
          answer: String(results[i]?.userAnswer || "").slice(0, 1500),
        }));
        setSaveMsg(null);
        supabase
          .from("quiz_sessions")
          .insert({
            project: quiz.projectName,
            specialty: settings.specialty,
            difficulty: settings.difficulty,
            pct,
            total_questions: total,
            details,
          })
          .then(({ error: err }) => {
            if (err) {
              setSaveMsg({ ok: false, text: `Score non enregistré : ${err.message}` });
            } else {
              setSaveMsg({ ok: true, text: "Score enregistré sur ton compte." });
              setHistory((h) => [entry, ...h].slice(0, 10));
            }
          });
      } else {
        setHistory(saveHistory(entry));
      }
      setStage("results");
      return;
    }
    setIndex(index + 1);
    setDraft("");
    setSelected(null);
    setError("");
  }

  function restart(keepFile) {
    setStage("upload");
    setQuiz(null);
    setResults([]);
    setIndex(0);
    setDraft("");
    setSelected(null);
    setError("");
    if (!keepFile) setFile(null);
  }

  async function submitAuth(e) {
    e.preventDefault();
    if (!supabase) return;
    setAuthBusy(true);
    setError("");
    setAuthInfo("");
    try {
      const email = authForm.email.trim();
      const password = authForm.password;
      if (authMode === "signup") {
        const { data, error: err } = await supabase.auth.signUp({ email, password });
        if (err) throw err;
        if (!data.session) {
          // Confirmation par e-mail activée dans Supabase : pas de connexion immédiate.
          setAuthMode("login");
          setAuthInfo("Compte créé. Confirme ton adresse avec le lien reçu par mail, puis connecte-toi.");
        }
      } else {
        const { error: err } = await supabase.auth.signInWithPassword({ email, password });
        if (err) throw err;
      }
      setAuthForm((f) => ({ ...f, password: "" }));
    } catch (err) {
      setError(authErrorText(err));
    } finally {
      setAuthBusy(false);
    }
  }

  async function signOut() {
    if (!supabase) return;
    await supabase.auth.signOut();
    setAuthMode("login");
    setAuthForm({ email: "", password: "" });
    setHistory([]);
    restart(false);
  }

  // ---------- Rendu ----------

  function renderAuth() {
    const signup = authMode === "signup";
    return (
      <div className="card">
        <h2 className="auth-title">{signup ? "Créer un compte" : "Connexion"}</h2>
        {error && <div className="error">{error}</div>}
        {authInfo && <div className="info">{authInfo}</div>}
        <form className="auth" onSubmit={submitAuth}>
          <label className="field">
            E-mail
            <input
              type="email"
              required
              autoComplete="email"
              value={authForm.email}
              onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
            />
          </label>
          <label className="field">
            Mot de passe {signup && "(8 caractères minimum)"}
            <input
              type="password"
              required
              minLength={8}
              autoComplete={signup ? "new-password" : "current-password"}
              value={authForm.password}
              onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
            />
          </label>
          <button type="submit" className="full" disabled={authBusy}>
            {authBusy ? "Patiente…" : signup ? "Créer mon compte" : "Me connecter"}
          </button>
        </form>
        <p className="switch">
          {signup ? "Tu as déjà un compte ? " : "Pas encore de compte ? "}
          <button
            type="button"
            className="linklike"
            onClick={() => {
              setAuthMode(signup ? "login" : "signup");
              setError("");
              setAuthInfo("");
            }}
          >
            {signup ? "Connecte-toi" : "Crée-en un"}
          </button>
        </p>
      </div>
    );
  }

  function renderUpload() {
    return (
      <>
        {error && <div className="error">{error}</div>}
        <div className="card">
          <div
            className={`drop ${dragOver ? "over" : ""}`}
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              pickFile(e.dataTransfer.files?.[0]);
            }}
          >
            <div className="big">📦</div>
            {file ? (
              <>
                <div className="name">{file.name}</div>
                <div className="hint">{formatSize(file.size)} — clique pour changer</div>
              </>
            ) : (
              <>
                <div className="name">Glisse ton projet en .zip ici</div>
                <div className="hint">ou clique pour choisir un fichier (max {MAX_ZIP_MB} Mo, sans node_modules)</div>
              </>
            )}
            <input
              ref={inputRef}
              type="file"
              accept=".zip,application/zip"
              hidden
              onChange={(e) => pickFile(e.target.files?.[0])}
            />
          </div>

          <div className="grid">
            <label className="field" style={{ gridColumn: "1 / -1" }}>
              Spécialité (oriente les questions)
              <select
                value={settings.specialty}
                onChange={(e) => setSettings({ ...settings, specialty: e.target.value })}
              >
                {SPECIALTIES.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Nombre de questions
              <select
                value={settings.count}
                onChange={(e) => setSettings({ ...settings, count: Number(e.target.value) })}
              >
                {COUNTS.map((n) => (
                  <option key={n} value={n}>{n} questions</option>
                ))}
              </select>
            </label>
            <label className="field">
              Difficulté
              <select
                value={settings.difficulty}
                onChange={(e) => setSettings({ ...settings, difficulty: e.target.value })}
              >
                {DIFFICULTIES.map((d) => (
                  <option key={d.value} value={d.value}>{d.label}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Type de questions
              <select
                value={settings.mode}
                onChange={(e) => setSettings({ ...settings, mode: e.target.value })}
              >
                {MODES.map((m) => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </select>
            </label>
            <label className="field">
              IA
              <select
                value={settings.provider}
                onChange={(e) => setSettings({ ...settings, provider: e.target.value })}
              >
                {PROVIDERS.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </label>
          </div>

          <button className="full" disabled={!file} onClick={generate}>
            Générer le quiz
          </button>
        </div>

        {history.length > 0 && (
          <div className="card history">
            <h3>{authOn ? "Mes derniers quiz" : "Derniers quiz"}</h3>
            {history.slice(0, 5).map((h, i) => (
              <div className="row" key={i}>
                <span>{h.project}</span>
                <span>
                  {h.pct}% · {h.count} q · {new Date(h.date).toLocaleDateString("fr-FR")}
                </span>
              </div>
            ))}
          </div>
        )}
      </>
    );
  }

  function renderLoading() {
    return (
      <div className="card loading">
        <div className="spinner" />
        <p><strong>Analyse de ton code en cours…</strong></p>
        <p>Lecture du zip, sélection des fichiers, génération des questions. Ça peut prendre 10 à 40 secondes.</p>
      </div>
    );
  }

  function renderQuiz() {
    const total = quiz.questions.length;
    const answered = Boolean(currentResult);
    const isLast = index + 1 >= total;

    return (
      <div className="card">
        <div className="progress">
          <div style={{ width: `${((index + (answered ? 1 : 0)) / total) * 100}%` }} />
        </div>
        <div className="meta">
          <span>Question {index + 1} / {total}</span>
          <span>{quiz.projectName}</span>
        </div>

        {index === 0 && quiz.resume && <p className="resume">{quiz.resume}</p>}

        <div className="badges">
          {current.fichier && (
            <span className="badge">
              {current.fichier}
              {current.ligne ? `:${current.ligne}` : ""}
            </span>
          )}
          <span className={`badge ${current.difficulte}`}>{current.difficulte}</span>
          <span className="badge">{current.type === "qcm" ? "QCM" : "réponse libre"}</span>
        </div>

        <CodeBlocks q={current} />

        <p className="question">{current.question}</p>

        {error && <div className="error">{error}</div>}

        {current.type === "qcm" ? (
          <div className="options">
            {current.options.map((opt, i) => {
              let cls = "option";
              if (answered) {
                if (i === current.bonne_reponse) cls += " right";
                else if (i === selected) cls += " wrong";
              } else if (i === selected) {
                cls += " selected";
              }
              return (
                <button key={i} className={cls} disabled={answered} onClick={() => setSelected(i)}>
                  {opt}
                </button>
              );
            })}
          </div>
        ) : (
          <textarea
            value={answered ? currentResult.userAnswer : draft}
            disabled={answered || checking}
            placeholder="Explique avec tes mots, comme à l'oral…"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") submit();
            }}
          />
        )}

        {answered && (
          <div className={`feedback ${currentResult.verdict}`}>
            <div className="head">
              <span>{VERDICT_LABEL[currentResult.verdict]}</span>
              <span>{currentResult.score}/10</span>
            </div>
            {current.type === "qcm" && currentResult.verdict === "incorrect" && (
              <p><strong>Bonne réponse :</strong> {currentResult.goodAnswer}</p>
            )}
            {currentResult.feedback && <p>{currentResult.feedback}</p>}
            {current.type === "ouverte" && currentResult.reponse_ideale && (
              <>
                <div className="label">Réponse attendue</div>
                <p>{currentResult.reponse_ideale}</p>
              </>
            )}
          </div>
        )}

        <div className="actions">
          {!answered && current.type === "ouverte" && <span className="kbd">Ctrl + Entrée pour valider</span>}
          {!answered ? (
            <button
              disabled={checking || (current.type === "qcm" ? selected === null : !draft.trim())}
              onClick={submit}
            >
              {checking ? "Correction en cours…" : "Valider"}
            </button>
          ) : (
            <button onClick={next}>{isLast ? "Voir mon résultat" : "Question suivante →"}</button>
          )}
        </div>
      </div>
    );
  }

  function renderResults() {
    const total = quiz.questions.length;
    const sum = results.reduce((a, r) => a + (r?.score || 0), 0);
    const pct = Math.round((sum / (total * 10)) * 100);
    const tone = pct >= 70 ? "good" : pct >= 45 ? "mid" : "low";
    const verdict =
      pct >= 85
        ? "Tu maîtrises vraiment ton code."
        : pct >= 60
        ? "Plutôt solide, quelques zones floues à retravailler."
        : pct >= 40
        ? "Des trous importants : relis les parties ratées."
        : "Tu devrais relire ton code en détail avant de le défendre.";

    const byFile = {};
    quiz.questions.forEach((q, i) => {
      const key = q.fichier || "(général)";
      (byFile[key] ||= []).push(results[i]?.score || 0);
    });
    const files = Object.entries(byFile)
      .map(([name, scores]) => ({ name, avg: scores.reduce((a, b) => a + b, 0) / scores.length }))
      .sort((a, b) => a.avg - b.avg);

    return (
      <>
        <div className="card score-ring">
          <div className={`pct ${tone}`}>{pct}%</div>
          <div className="verdict">{verdict}</div>
          <div className="verdict">{sum} / {total * 10} points · {quiz.projectName}</div>
          {saveMsg && <div className={`savemsg ${saveMsg.ok ? "" : "err"}`}>{saveMsg.text}</div>}
        </div>

        <div className="card weak">
          <h3>Compréhension par fichier</h3>
          {files.map((f) => (
            <div className="bar-row" key={f.name}>
              <div className="lab">
                <span>{f.name}</span>
                <span>{f.avg.toFixed(1)}/10</span>
              </div>
              <div className="bar">
                <div style={{ width: `${f.avg * 10}%`, background: scoreColor(f.avg) }} />
              </div>
            </div>
          ))}
        </div>

        <div className="card detail">
          <h3>Détail des questions</h3>
          {quiz.questions.map((q, i) => {
            const r = results[i] || { score: 0, verdict: "incorrect" };
            return (
              <details className="q" key={i}>
                <summary>
                  <span>{i + 1}. {q.question}</span>
                  <span className={`score-chip ${r.verdict}`}>{r.score}/10</span>
                </summary>
                <div className="body">
                  {q.fichier && <p><strong>Fichier :</strong> {q.fichier}{q.ligne ? `:${q.ligne}` : ""}</p>}
                  <CodeBlocks q={q} />
                  <p><strong>Ta réponse :</strong> {r.userAnswer || "(aucune)"}</p>
                  {q.type === "qcm" && <p><strong>Bonne réponse :</strong> {r.goodAnswer || q.options[q.bonne_reponse]}</p>}
                  {r.feedback && <p>{r.feedback}</p>}
                  {q.type === "ouverte" && r.reponse_ideale && (
                    <p><strong>Réponse attendue :</strong> {r.reponse_ideale}</p>
                  )}
                </div>
              </details>
            );
          })}
        </div>

        <div className="actions" style={{ justifyContent: "center" }}>
          <button className="ghost" onClick={() => restart(false)}>Nouveau zip</button>
          <button onClick={() => restart(true)}>Refaire un quiz sur ce zip</button>
        </div>
      </>
    );
  }

  return (
    <main className="wrap">
      <header className="top">
        <h1>CodeQuiz</h1>
        <p>Envoie ton projet, l'IA vérifie que tu comprends vraiment ton code.</p>
        {authOn && session && (
          <div className="userbar">
            <span>{session.user.email}</span>
            <button className="ghost small" onClick={signOut}>Déconnexion</button>
          </div>
        )}
      </header>

      {authOn && !authReady && (
        <div className="card loading"><div className="spinner" /></div>
      )}
      {authOn && authReady && !session && renderAuth()}
      {authReady && (!authOn || session) && (
        <>
          {stage === "upload" && renderUpload()}
          {stage === "loading" && renderLoading()}
          {stage === "quiz" && quiz && current && renderQuiz()}
          {stage === "results" && quiz && renderResults()}
        </>
      )}
    </main>
  );
}

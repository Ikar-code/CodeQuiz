// Lecture d'un .zip de projet : filtrage, nettoyage, découpage pour l'IA.
// Le code du zip n'est JAMAIS exécuté ni écrit sur disque : il est seulement lu en mémoire.

import JSZip from "jszip";

export class UserError extends Error {}

export const LIMITS = {
  maxZipBytes: 4 * 1024 * 1024, // Vercel refuse les requêtes > 4,5 Mo
  maxEntries: 3000,
  maxFileBytes: 200 * 1024,
  maxTotalBytes: 40 * 1024 * 1024, // protection contre les zip bombs
  maxLinesPerFile: 300,
  maxTreeEntries: 250,
};

const IGNORED_DIRS = new Set([
  "node_modules", ".git", ".next", "dist", "build", "out", "target", "vendor",
  "__pycache__", "venv", ".venv", "coverage", ".idea", ".vscode", "__MACOSX",
  ".gradle", "obj", "Pods", ".dart_tool", ".cache", "bower_components",
]);

const CODE_EXT = new Set([
  "js", "jsx", "mjs", "cjs", "ts", "tsx", "vue", "svelte", "py", "php", "java",
  "kt", "kts", "c", "h", "cpp", "hpp", "cc", "cs", "go", "rs", "rb", "swift",
  "dart", "lua", "sql", "html", "htm", "css", "scss", "sh", "bat", "ps1",
]);

const SPECIAL_FILES = new Set([
  "package.json", "composer.json", "requirements.txt", "pom.xml", "build.gradle",
  "build.gradle.kts", "AndroidManifest.xml", "Dockerfile", "docker-compose.yml",
  "Cargo.toml", "go.mod", "pyproject.toml", "Gemfile", "README.md",
]);

const IGNORED_FILES =
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|poetry\.lock|Cargo\.lock)$/;

// On masque les secrets avant d'envoyer le code à une API tierce.
const SECRET_ASSIGN =
  /((?:api[_-]?key|secret|token|passwd|password|private[_-]?key)["']?\s*[:=]\s*)(["'])[^"'\n]{8,}\2/gi;
const SECRET_TOKENS =
  /\b(AIza[0-9A-Za-z_-]{30,}|gsk_[0-9A-Za-z]{20,}|sk-[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{30,})\b/g;

function redact(text) {
  return text.replace(SECRET_ASSIGN, "$1$2[REDACTED]$2").replace(SECRET_TOKENS, "[REDACTED]");
}

function extOf(name) {
  return name.includes(".") ? name.split(".").pop().toLowerCase() : "";
}

function shouldKeep(path) {
  const parts = path.split("/");
  if (parts.some((p) => IGNORED_DIRS.has(p))) return false;
  const name = parts[parts.length - 1];
  if (name.startsWith(".")) return false; // .env, .gitignore, etc.
  if (IGNORED_FILES.test(path)) return false;
  if (/\.min\.(js|css)$/.test(name)) return false;
  if (SPECIAL_FILES.has(name)) return true;
  return CODE_EXT.has(extOf(name));
}

// Si tout le zip est dans un seul dossier racine (cas classique), on l'enlève.
function commonPrefix(names) {
  const first = names[0].split("/")[0];
  if (!names.every((n) => n.includes("/") && n.split("/")[0] === first)) return "";
  return first + "/";
}

function scoreFile(path, lines) {
  const name = path.split("/").pop();
  if (SPECIAL_FILES.has(name)) return 40;
  const depth = path.split("/").length - 1;
  let s = Math.min(lines, LIMITS.maxLinesPerFile) - depth * 8;
  if (/(^|\/)(main|index|app|server|api|route|routes|controller|service|model|handler|views?|core|utils?)\b/i.test(path)) s += 60;
  if (/\.(test|spec)\./.test(path) || /(^|\/)(tests?|__tests__)\//.test(path)) s -= 80;
  if (/\.(css|scss|html|htm)$/.test(path)) s -= 60;
  return s;
}

export async function extractProject(buffer) {
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new UserError("Impossible de lire ce fichier : est-ce bien un .zip valide ?");
  }

  const entries = Object.values(zip.files).filter((e) => !e.dir);
  if (entries.length === 0) throw new UserError("Le zip est vide.");
  if (entries.length > LIMITS.maxEntries) {
    throw new UserError(
      `Zip trop volumineux (${entries.length} fichiers, max ${LIMITS.maxEntries}). Retire node_modules, build, .git avant de zipper.`
    );
  }

  let declaredTotal = 0;
  for (const e of entries) declaredTotal += e._data?.uncompressedSize || 0;
  if (declaredTotal > LIMITS.maxTotalBytes) {
    throw new UserError("Le contenu décompressé du zip est trop gros.");
  }

  const prefix = commonPrefix(entries.map((e) => e.name.replace(/\\/g, "/")));

  const files = [];
  const keptPaths = [];
  const langCount = {};
  let skippedBig = 0;
  let skippedBinary = 0;

  for (const entry of entries) {
    let path = entry.name.replace(/\\/g, "/");
    if (prefix && path.startsWith(prefix)) path = path.slice(prefix.length);
    if (!path || path.split("/").includes("..")) continue;
    if (!shouldKeep(path)) continue;

    keptPaths.push(path);
    const ext = extOf(path.split("/").pop());
    if (ext) langCount[ext] = (langCount[ext] || 0) + 1;

    if ((entry._data?.uncompressedSize || 0) > LIMITS.maxFileBytes) {
      skippedBig++;
      continue;
    }
    const raw = await entry.async("string");
    if (raw.includes("\u0000")) {
      skippedBinary++;
      continue;
    }

    const lines = redact(raw.replace(/\r\n/g, "\n")).split("\n");
    const truncated = lines.length > LIMITS.maxLinesPerFile;
    const content = truncated
      ? lines.slice(0, LIMITS.maxLinesPerFile).join("\n") + "\n// ... [fichier tronqué]"
      : lines.join("\n");

    if (content.trim().length === 0) continue;
    files.push({ path, content, lines: lines.length, score: scoreFile(path, lines.length) });
  }

  keptPaths.sort();
  const shown = keptPaths.slice(0, LIMITS.maxTreeEntries);
  const tree =
    shown.join("\n") +
    (keptPaths.length > shown.length ? `\n... (+${keptPaths.length - shown.length} autres fichiers)` : "");

  const languages = Object.entries(langCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([ext, n]) => `${ext} (${n})`)
    .join(", ");

  return {
    files,
    tree,
    stats: {
      totalEntries: entries.length,
      keptCount: keptPaths.length,
      analyzedCount: files.length,
      skippedBig,
      skippedBinary,
      languages,
    },
  };
}

// Construit le bloc de code envoyé à l'IA en respectant un budget de caractères.
// Les fichiers les plus "importants" passent en premier.
export function buildContext(project, budget) {
  const sorted = [...project.files].sort((a, b) => b.score - a.score);
  const parts = [];
  const included = [];
  let used = 0;

  for (const f of sorted) {
    const header = `\n=== FICHIER: ${f.path} ===\n`;
    const room = budget - used - header.length;
    if (room < 800) continue;
    let body = f.content;
    if (body.length > room) body = body.slice(0, room) + "\n// ... [tronqué pour la taille]";
    parts.push(header + body + "\n");
    used += header.length + body.length;
    included.push(f.path);
  }
  return { text: parts.join(""), included };
}

function findFile(project, path) {
  if (!path) return null;
  const clean = String(path).replace(/\\/g, "/").replace(/^\.?\//, "");
  return (
    project.files.find((f) => f.path === clean) ||
    project.files.find((f) => f.path.endsWith("/" + clean) || clean.endsWith("/" + f.path)) ||
    null
  );
}

const norm = (s) => s.replace(/\s+/g, " ").trim();

// L'IA peut halluciner ou déformer un extrait : on le re-extrait depuis le vrai fichier.
export function resolveExcerpt(project, fichier, extrait) {
  const file = findFile(project, fichier);
  const base = { fichier: file ? file.path : fichier || "", extrait: "", ligne: null };
  if (!file || !extrait) return base;

  const exLines = String(extrait).split("\n");
  const firstIdx = exLines.findIndex((l) => l.trim().length > 0);
  if (firstIdx === -1) return base;

  const wanted = norm(exLines[firstIdx]);
  const lines = file.content.split("\n");
  const at = lines.findIndex((l) => norm(l) === wanted);
  if (at === -1) return base;

  const count = Math.min(exLines.length - firstIdx, 30);
  return {
    fichier: file.path,
    extrait: lines.slice(at, at + count).join("\n"),
    ligne: at + 1,
  };
}

// Affiche l'extrait principal puis le code lié (fonctions définies ailleurs), pour répondre sans chercher dans les fichiers.
export default function CodeBlocks({ q }) {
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

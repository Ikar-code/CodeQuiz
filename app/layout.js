import "./globals.css";

export const metadata = {
  title: "CodeQuiz — Défends ton code",
  description:
    "Envoie ton projet en .zip, l'IA te pose des questions techniques pour vérifier que tu comprends vraiment ton code.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}

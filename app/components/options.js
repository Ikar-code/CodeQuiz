// Réglages de quiz partagés entre le mode solo (page.js) et les groupes (Groups.js).

export const DIFFICULTIES = [
  { value: "debutant", label: "Débutant" },
  { value: "intermediaire", label: "Intermédiaire" },
  { value: "expert", label: "Expert" },
];
export const MODES = [
  { value: "mixte", label: "Mixte (QCM + ouvertes)" },
  { value: "qcm", label: "QCM uniquement" },
  { value: "ouverte", label: "Questions ouvertes" },
];
// La spécialité change le ton et les thèmes des questions (voir lib/prompts.js)
export const SPECIALTIES = [
  { value: "slam", label: "BTS SIO — SLAM (développement)" },
  { value: "sisr", label: "BTS SIO — SISR (systèmes et réseaux)" },
  { value: "sio", label: "BTS SIO — tronc commun" },
  { value: "general", label: "Général (sans orientation)" },
];
export const PROVIDERS = [
  { value: "auto", label: "Auto (Gemini puis Groq)" },
  { value: "gemini", label: "Gemini" },
  { value: "groq", label: "Groq" },
];
export const COUNTS = [5, 8, 10, 12];

// Réglages propres aux groupes
export const MAX_PLAYER_OPTIONS = [2, 3, 4, 5, 6, 8, 10, 15, 20, 30];
export const TIMER_OPTIONS = [
  { value: 0, label: "Sans limite" },
  { value: 30, label: "30 secondes" },
  { value: 60, label: "1 minute" },
  { value: 90, label: "1 minute 30" },
  { value: 120, label: "2 minutes" },
  { value: 180, label: "3 minutes" },
  { value: 300, label: "5 minutes" },
];
export const DURATION_OPTIONS = [
  { value: 1, label: "1 heure" },
  { value: 6, label: "6 heures" },
  { value: 24, label: "24 heures" },
  { value: 72, label: "3 jours" },
  { value: 168, label: "7 jours" },
];

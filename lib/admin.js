// Client Supabase "admin" : réservé au SERVEUR (routes /api). Ne jamais l'importer dans un composant client.
// Utilise la clé secrète (Supabase > Project Settings > API Keys > Secret keys), jamais préfixée par NEXT_PUBLIC_.
import { createClient } from "@supabase/supabase-js";

let client = null;

export function adminEnabled() {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

export function admin() {
  if (!client) {
    client = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return client;
}

import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// Client navigateur (connexion + historique des scores).
// null si Supabase n'est pas configuré : le site marche alors sans comptes, comme avant.
export const supabase = url && key ? createClient(url, key) : null;

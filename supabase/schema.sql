-- CodeQuiz : table des scores, un historique par utilisateur.
-- À coller dans Supabase : SQL Editor > New query > Run. Peut être relancé sans risque.

create table if not exists public.quiz_sessions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at      timestamptz not null default now(),
  project         text not null,
  specialty       text,
  difficulty      text,
  pct             integer not null check (pct between 0 and 100),
  total_questions integer not null check (total_questions > 0),
  details         jsonb not null default '[]'::jsonb check (pg_column_size(details) < 100000)
);

create index if not exists quiz_sessions_user_date_idx
  on public.quiz_sessions (user_id, created_at desc);

-- Sécurité : chacun ne voit, n'ajoute et ne supprime que SES lignes.
alter table public.quiz_sessions enable row level security;

drop policy if exists "Chacun lit ses sessions" on public.quiz_sessions;
create policy "Chacun lit ses sessions"
  on public.quiz_sessions for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Chacun ajoute ses sessions" on public.quiz_sessions;
create policy "Chacun ajoute ses sessions"
  on public.quiz_sessions for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Chacun supprime ses sessions" on public.quiz_sessions;
create policy "Chacun supprime ses sessions"
  on public.quiz_sessions for delete to authenticated
  using (auth.uid() = user_id);

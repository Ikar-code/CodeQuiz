-- CodeQuiz : bibliothèque de projets (quiz publics ou privés) + classement par projet.
-- À coller dans Supabase : SQL Editor > New query > Run. Peut être relancé sans risque.
-- Comme pour les groupes : tables accessibles UNIQUEMENT par le serveur du site (clé secrète), aucune policy.

-- Pseudo public de chaque joueur (affiché dans les classements publics, jamais l'e-mail).
create table if not exists public.quiz_profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  pseudo     text not null check (char_length(pseudo) between 2 and 24),
  created_at timestamptz not null default now()
);
create unique index if not exists quiz_profiles_pseudo_idx on public.quiz_profiles (lower(pseudo));

-- Un projet de la bibliothèque = un quiz figé (questions AVEC bonnes réponses, jamais envoyées avant la fin).
-- Le zip n'est PAS conservé.
create table if not exists public.quiz_library (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references auth.users (id) on delete cascade,
  title          text not null check (char_length(title) between 1 and 80),
  project        text not null,
  resume         text,
  specialty      text,
  difficulty     text,
  visibility     text not null default 'private' check (visibility in ('public', 'private')),
  question_count integer not null,
  questions      jsonb not null,
  created_at     timestamptz not null default now()
);
create index if not exists quiz_library_owner_idx on public.quiz_library (owner_id, created_at desc);
create index if not exists quiz_library_public_idx on public.quiz_library (visibility, created_at desc);

-- Tentative en cours / dernière tentative de chaque joueur sur un projet.
create table if not exists public.quiz_library_runs (
  library_id          uuid not null references public.quiz_library (id) on delete cascade,
  user_id             uuid not null references auth.users (id) on delete cascade,
  started_at          timestamptz not null default now(),
  question_started_at timestamptz,
  current_index       integer not null default 0,
  answers             jsonb not null default '[]'::jsonb,
  finished_at         timestamptz,
  primary key (library_id, user_id)
);

-- Meilleur score de chaque joueur sur chaque projet (c'est ce qui fait le classement).
create table if not exists public.quiz_library_scores (
  library_id   uuid not null references public.quiz_library (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  best_pct     integer not null,
  best_score   numeric not null,
  best_time_ms bigint not null default 0,
  plays        integer not null default 1,
  updated_at   timestamptz not null default now(),
  primary key (library_id, user_id)
);

-- Stock de questions : questions tirées pour la tentative en cours + combien de fois chaque question a été vue.
alter table public.quiz_library_runs add column if not exists picked jsonb not null default '[]'::jsonb;
alter table public.quiz_library_runs add column if not exists seen jsonb not null default '{}'::jsonb;

alter table public.quiz_profiles enable row level security;
alter table public.quiz_library enable row level security;
alter table public.quiz_library_runs enable row level security;
alter table public.quiz_library_scores enable row level security;
revoke all on public.quiz_profiles from anon, authenticated;
revoke all on public.quiz_library from anon, authenticated;
revoke all on public.quiz_library_runs from anon, authenticated;
revoke all on public.quiz_library_scores from anon, authenticated;

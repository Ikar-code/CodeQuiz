-- CodeQuiz : parties de groupe (un chef choisit le zip, tous jouent le même quiz, classement à la fin).
-- À coller dans Supabase : SQL Editor > New query > Run (après supabase/schema.sql). Peut être relancé sans risque.
--
-- Ces tables ne sont accessibles QUE par le serveur du site (clé secrète) : aucune policy n'est créée,
-- donc le navigateur ne peut ni lire les bonnes réponses, ni modifier un score.

create table if not exists public.quiz_groups (
  id                   uuid primary key default gen_random_uuid(),
  code                 text not null unique,
  owner_id             uuid not null references auth.users (id) on delete cascade,
  name                 text not null check (char_length(name) between 1 and 60),
  project              text not null,
  specialty            text,
  difficulty           text,
  max_players          integer not null check (max_players between 2 and 30),
  seconds_per_question integer check (seconds_per_question between 10 and 900), -- null = sans limite
  closes_at            timestamptz not null,   -- fin de la partie
  closed_at            timestamptz,            -- clôture anticipée par le chef
  questions            jsonb not null,         -- questions AVEC les bonnes réponses (jamais envoyées avant la fin)
  created_at           timestamptz not null default now()
);

create table if not exists public.quiz_group_members (
  group_id            uuid not null references public.quiz_groups (id) on delete cascade,
  user_id             uuid not null references auth.users (id) on delete cascade,
  pseudo              text not null check (char_length(pseudo) between 2 and 24),
  joined_at           timestamptz not null default now(),
  started_at          timestamptz,             -- début de la tentative (une seule par personne)
  finished_at         timestamptz,
  current_index       integer not null default 0,
  question_started_at timestamptz,             -- sert à vérifier le timer côté serveur
  answers             jsonb not null default '[]'::jsonb,
  primary key (group_id, user_id)
);

create unique index if not exists quiz_group_members_pseudo_idx
  on public.quiz_group_members (group_id, lower(pseudo));
create index if not exists quiz_group_members_user_idx
  on public.quiz_group_members (user_id);
create index if not exists quiz_groups_owner_idx
  on public.quiz_groups (owner_id, created_at desc);

-- Sécurité : RLS activée SANS aucune policy = personne côté navigateur n'a accès.
alter table public.quiz_groups enable row level security;
alter table public.quiz_group_members enable row level security;
revoke all on public.quiz_groups from anon, authenticated;
revoke all on public.quiz_group_members from anon, authenticated;

-- ---------- Mode « tout le monde avance ensemble » (ajouté ensuite, relançable sans risque) ----------
alter table public.quiz_groups add column if not exists sync boolean not null default false;
alter table public.quiz_groups add column if not exists launched_at timestamptz;              -- lancement par le chef
alter table public.quiz_groups add column if not exists sync_index integer not null default 0; -- question en cours pour tout le groupe
alter table public.quiz_groups add column if not exists sync_question_started_at timestamptz;

-- Incident Response Agent — Supabase PostgreSQL Schema
-- Paste and execute this entire script in the Supabase SQL Editor.

create extension if not exists pgcrypto;

-- Optional pgvector extension for future dense embedding retrieval
-- TODO: Populate incidents.embedding (e.g., 1536-dim OpenAI/Voyage or 768-dim embeddings)
-- and add cosine similarity (<=>) into search_incidents() for hybrid vector + keyword retrieval.
create extension if not exists vector;

-- Helper function to flatten jsonb string arrays cleanly for immutable tsvector indexing
create or replace function public.jsonb_array_to_search_text(val jsonb)
returns text
language sql
immutable
as $$
  select coalesce(string_agg(elem, ' '), '')
  from jsonb_array_elements_text(
    case when jsonb_typeof(val) = 'array' then val else '[]'::jsonb end
  ) as elem;
$$;

-- 1. Runbooks table
create table if not exists public.runbooks (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  steps jsonb not null default '[]'::jsonb,
  success_rate numeric(5,2) not null default 100.00,
  times_used integer not null default 0,
  last_used timestamptz,
  created_at timestamptz not null default now()
);

-- 2. Incidents table
create table if not exists public.incidents (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  date timestamptz not null default now(),
  severity text not null check (severity in ('SEV1', 'SEV2', 'SEV3', 'SEV4')),
  services_affected jsonb not null default '[]'::jsonb,
  symptoms text not null,
  error_signatures jsonb not null default '[]'::jsonb,
  root_cause text not null default '',
  resolution_steps jsonb not null default '[]'::jsonb,
  runbook_id uuid references public.runbooks(id) on delete set null,
  runbook_effective text check (runbook_effective in ('yes', 'no', 'partial')),
  time_to_detect integer not null default 0,
  time_to_resolve integer not null default 0,
  tags jsonb not null default '[]'::jsonb,
  postmortem_lessons text not null default '',
  follow_up_actions jsonb not null default '[]'::jsonb,
  -- Optional pgvector embedding column (TODO: wire embedding generation & IVFFlat/HNSW index)
  embedding vector(1536),
  search_vector tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', public.jsonb_array_to_search_text(error_signatures)), 'A') ||
    setweight(to_tsvector('english', public.jsonb_array_to_search_text(tags)), 'B') ||
    setweight(to_tsvector('english', coalesce(symptoms, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(root_cause, '')), 'C')
  ) stored,
  created_at timestamptz not null default now()
);

create index if not exists idx_incidents_search_vector on public.incidents using gin (search_vector);
create index if not exists idx_incidents_date on public.incidents (date desc);
create index if not exists idx_incidents_severity on public.incidents (severity);

-- 3. Outcomes table (Learning loop feedback)
create table if not exists public.outcomes (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid references public.incidents(id) on delete cascade,
  suggestion_id text not null,
  worked boolean not null,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_outcomes_incident_id on public.outcomes (incident_id);

-- 4. Timeline entries table
create table if not exists public.timeline_entries (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid references public.incidents(id) on delete cascade,
  action text not null,
  actor text not null default 'oncall-engineer',
  timestamp timestamptz not null default now()
);

create index if not exists idx_timeline_entries_incident_id on public.timeline_entries (incident_id, timestamp asc);

-- 5. Chat sessions table
create table if not exists public.chat_sessions (
  id uuid primary key default gen_random_uuid(),
  incident_context text not null default '',
  messages jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Enable Row Level Security on all tables
alter table public.runbooks enable row level security;
alter table public.incidents enable row level security;
alter table public.outcomes enable row level security;
alter table public.timeline_entries enable row level security;
alter table public.chat_sessions enable row level security;

-- Note: Backend Express server uses SUPABASE_SECRET_KEY (service_role), which bypasses RLS safely on the server.
-- Optional read-only policy for authenticated clients if SUPABASE_PUBLISHABLE_KEY is used directly:
drop policy if exists "Allow authenticated read runbooks" on public.runbooks;
create policy "Allow authenticated read runbooks" on public.runbooks for select to authenticated using (true);

drop policy if exists "Allow authenticated read incidents" on public.incidents;
create policy "Allow authenticated read incidents" on public.incidents for select to authenticated using (true);

drop policy if exists "Allow authenticated read outcomes" on public.outcomes;
create policy "Allow authenticated read outcomes" on public.outcomes for select to authenticated using (true);

drop policy if exists "Allow authenticated read timeline_entries" on public.timeline_entries;
create policy "Allow authenticated read timeline_entries" on public.timeline_entries for select to authenticated using (true);

drop policy if exists "Allow authenticated read chat_sessions" on public.chat_sessions;
create policy "Allow authenticated read chat_sessions" on public.chat_sessions for select to authenticated using (true);

-- Hybrid Search RPC: combines full-text tsvector ranking + structural overlap (tags, services, error_signatures) + outcome feedback boost
create or replace function public.search_incidents(
  query_text text,
  filter_services text[] default '{}',
  filter_tags text[] default '{}',
  match_limit integer default 5
)
returns table (
  id uuid,
  title text,
  date timestamptz,
  severity text,
  services_affected jsonb,
  symptoms text,
  error_signatures jsonb,
  root_cause text,
  resolution_steps jsonb,
  runbook_id uuid,
  runbook_effective text,
  time_to_detect integer,
  time_to_resolve integer,
  tags jsonb,
  postmortem_lessons text,
  follow_up_actions jsonb,
  created_at timestamptz,
  keyword_score double precision,
  semantic_score double precision,
  outcome_adjustment double precision,
  combined_score double precision
)
language plpgsql
security definer
as $$
declare
  ts_query tsquery;
  lower_query text := lower(coalesce(query_text, ''));
begin
  -- Build permissive OR-based tsquery from meaningful tokens in query_text
  select to_tsquery(
    'english',
    coalesce(
      nullif(
        (
          select string_agg(lexeme || ':*', ' | ')
          from (
            select distinct regexp_replace(word, '[^a-zA-Z0-9_]', '', 'g') as lexeme
            from unnest(regexp_split_to_array(lower_query, '\s+')) as word
            where length(regexp_replace(word, '[^a-zA-Z0-9_]', '', 'g')) >= 3
            limit 18
          ) tokens
          where lexeme <> ''
        ),
        ''
      ),
      'incident'
    )
  ) into ts_query;

  return query
  with outcome_stats as (
    select
      o.incident_id,
      sum(case when o.worked then 1 else -1 end)::double precision as net_votes
    from public.outcomes o
    group by o.incident_id
  ),
  scored as (
    select
      i.*,
      coalesce(ts_rank_cd(i.search_vector, ts_query), 0)::double precision as kw_score,
      (
        -- Error signature substring match
        (
          select coalesce(count(*), 0) * 0.45
          from jsonb_array_elements_text(i.error_signatures) as sig
          where lower_query like '%' || lower(sig) || '%'
             or lower(sig) = any(regexp_split_to_array(lower_query, '\s+'))
        ) +
        -- Tag match against query text or filter_tags
        (
          select coalesce(count(*), 0) * 0.25
          from jsonb_array_elements_text(i.tags) as tg
          where lower_query like '%' || lower(tg) || '%'
             or tg = any(filter_tags)
        ) +
        -- Service match against query text or filter_services
        (
          select coalesce(count(*), 0) * 0.30
          from jsonb_array_elements_text(i.services_affected) as svc
          where lower_query like '%' || lower(svc) || '%'
             or svc = any(filter_services)
        )
      )::double precision as sem_score,
      coalesce(os.net_votes * 0.12, 0)::double precision as out_adj
    from public.incidents i
    left join outcome_stats os on os.incident_id = i.id
  )
  select
    s.id,
    s.title,
    s.date,
    s.severity,
    s.services_affected,
    s.symptoms,
    s.error_signatures,
    s.root_cause,
    s.resolution_steps,
    s.runbook_id,
    s.runbook_effective,
    s.time_to_detect,
    s.time_to_resolve,
    s.tags,
    s.postmortem_lessons,
    s.follow_up_actions,
    s.created_at,
    s.kw_score as keyword_score,
    s.sem_score as semantic_score,
    s.out_adj as outcome_adjustment,
    (s.kw_score * 1.2 + s.sem_score + s.out_adj)::double precision as combined_score
  from scored s
  where (s.kw_score > 0 or s.sem_score > 0 or lower_query = '')
  order by (s.kw_score * 1.2 + s.sem_score + s.out_adj) desc, s.date desc
  limit greatest(1, least(match_limit, 25));
end;
$$;

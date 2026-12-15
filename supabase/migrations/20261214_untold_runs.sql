-- UNTOLD BRAIN v0.2: persistent research runs + private PDF storage. Table and bucket are prefixed "untold" so the
-- app can share a Supabase project with other apps. Applied to project nbqrhjajkpgwsmzhyqrf (org CYRA).
create table if not exists public.untold_runs (
  id text primary key,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  tier text not null default 'full' check (tier in ('snapshot','brief','full')),
  status text not null check (status in ('queued','running','needs_input','failed','done')),
  current_stage text,
  person_name text,
  company text,
  location text,
  input_text text not null,
  summary jsonb,
  state jsonb not null,
  pdf_path text,
  step_started_at timestamptz,
  error jsonb
);
create index if not exists untold_runs_created_at_idx on public.untold_runs (created_at desc);
alter table public.untold_runs enable row level security;
-- No policies: only the service role (the server) can read or write.

insert into storage.buckets (id, name, public)
values ('untold-pdfs', 'untold-pdfs', false)
on conflict (id) do nothing;

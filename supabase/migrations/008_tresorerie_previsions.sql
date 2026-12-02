-- Instantanés de la prévision de trésorerie, enregistrés à chaque synchronisation bancaire
-- (permet de suivre la fiabilité des prévisions dans le temps).
create table if not exists public.tresorerie_previsions (
  id          bigint generated always as identity primary key,
  cree_le     timestamptz not null default now(),
  structure   text not null default '',        -- '' = toutes structures
  solde_fin   numeric,
  point_bas   numeric,
  date_point_bas text,
  details     jsonb not null default '{}'::jsonb
);
create index if not exists tresorerie_previsions_cree_idx on public.tresorerie_previsions (cree_le);
alter table public.tresorerie_previsions enable row level security;
drop policy if exists "connecte_lecture" on public.tresorerie_previsions;
create policy "connecte_lecture" on public.tresorerie_previsions for select to authenticated using (true);
revoke all on public.tresorerie_previsions from anon;

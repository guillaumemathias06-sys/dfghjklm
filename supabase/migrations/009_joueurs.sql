-- Joueurs des réservations Playtomic, sous identifiant pseudonyme (HMAC), sans nom ni coordonnées.
create table if not exists public.playtomic_participants (
  booking_id   text not null references public.playtomic_bookings (booking_id) on delete cascade,
  joueur       text not null,           -- HMAC-SHA256 tronqué de l'identifiant Playtomic
  proprietaire boolean not null default false,  -- titulaire de la réservation (celui qui réserve et paie)
  type         text,                    -- CUSTOMER, GUEST, CONTACT
  primary key (booking_id, joueur)
);
create index if not exists playtomic_participants_joueur_idx on public.playtomic_participants (joueur);
alter table public.playtomic_participants enable row level security;
drop policy if exists "connecte_lecture" on public.playtomic_participants;
create policy "connecte_lecture" on public.playtomic_participants for select to authenticated using (true);
revoke all on public.playtomic_participants from anon;

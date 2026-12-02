-- Seuil d'inactivité des clients en location (jours sans réservation), réglable dans l'application.
alter table public.reglages add column if not exists seuil_inactivite int not null default 45 check (seuil_inactivite between 7 and 365);

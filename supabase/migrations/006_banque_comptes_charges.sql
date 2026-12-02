-- Comptes qui ont déjà des opérations réelles en base (pour décider de recharger tout l'historique ou non).
create or replace function public.banque_comptes_charges()
returns table (compte_id bigint)
language sql stable security invoker set search_path = public
as $$ select distinct compte_id from public.banque_operations where not a_venir $$;
revoke all on function public.banque_comptes_charges() from anon;

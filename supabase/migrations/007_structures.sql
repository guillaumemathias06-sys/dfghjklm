-- Trois structures : Association, Société, Snack.
alter table public.banque_comptes drop constraint if exists banque_comptes_structure_check;
update public.banque_comptes set structure = 'Société' where structure = 'SARL';
alter table public.banque_comptes add constraint banque_comptes_structure_check check (structure in ('', 'Association', 'Société', 'Snack'));

-- Moyennes pondérées et graphique « Évolution »
--
-- 1. Coefficient et type de notation (normale, bonus, formative) d'une évaluation : rangés dans la colonne
--    evaluations.data (JSON), comme les autres réglages de l'évaluation. Aucune colonne à ajouter ; une évaluation
--    sans ces champs vaut coefficient 1, type « normale » (c'est le cas de toutes les évaluations existantes).
--
-- 2. Découpage de l'année (Réglages) : table periods, une ligne par période (S1, T2…), écrite par son auteur,
--    lue par les professeurs (un seul découpage pour l'établissement). Les élèves ne la lisent pas : ils reçoivent
--    les périodes avec les moyennes de leur classe (point 3).
--
-- 3. Agrégats de classe pour l'espace élève : table class_stats. Uniquement des chiffres collectifs
--    (moyenne et effectifs par tranche de 4 points pour une évaluation ; moyenne de la classe sur une période).
--    Jamais de note individuelle : un élève ne lit que sa propre note (result_shares) et ces agrégats.
--    Écrite par les professeurs qui peuvent modifier la classe ; lue par les professeurs et les élèves de la classe.

-- ---------- Périodes ----------
create table public.periods (
  id text primary key,
  owner_id uuid not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false
);
create index on public.periods (updated_at);
create trigger touch before insert or update on public.periods for each row execute function public.touch();
alter table public.periods enable row level security;
grant select, insert, update, delete on public.periods to authenticated;
grant select, insert, update, delete on public.periods to service_role;

create policy periods_read on public.periods for select using (owner_id = auth.uid() or public.is_teacher());
create policy periods_write on public.periods for insert with check (owner_id = auth.uid() and public.is_teacher());
create policy periods_update on public.periods for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy periods_delete on public.periods for delete using (owner_id = auth.uid());

-- ---------- Agrégats de classe ----------
create table public.class_stats (
  id text primary key, -- eval|évaluation|classe ou period|période|classe
  group_id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false
);
create index on public.class_stats (group_id);
create index on public.class_stats (updated_at);
create trigger touch before insert or update on public.class_stats for each row execute function public.touch();
alter table public.class_stats enable row level security;
grant select, insert, update, delete on public.class_stats to authenticated;
grant select, insert, update, delete on public.class_stats to service_role;

-- Lecture : professeurs de la classe et élèves membres de la classe (my_group_ids couvre les deux)
create policy cs_read on public.class_stats for select
  using (group_id = any (array(select public.my_group_ids())));
-- Écriture : professeurs autorisés à modifier la classe (propriétaire, co-enseignant en modification)
create policy cs_insert on public.class_stats for insert
  with check (public.is_teacher() and group_id = any (array(select public.my_editable_group_ids())));
create policy cs_update on public.class_stats for update
  using (public.is_teacher() and group_id = any (array(select public.my_editable_group_ids())))
  with check (public.is_teacher() and group_id = any (array(select public.my_editable_group_ids())));
create policy cs_delete on public.class_stats for delete
  using (public.is_teacher() and group_id = any (array(select public.my_editable_group_ids())));

-- Aucun droit sans compte (droits parfois donnés d'office par Supabase)
revoke all on public.periods from anon;
revoke all on public.class_stats from anon;

-- ---------- Démo en lecture seule ----------
create policy demo_readonly_ins on public.periods as restrictive for insert to authenticated with check (not public.is_demo_session());
create policy demo_readonly_upd on public.periods as restrictive for update to authenticated using (not public.is_demo_session());
create policy demo_readonly_del on public.periods as restrictive for delete to authenticated using (not public.is_demo_session());
create policy demo_readonly_ins on public.class_stats as restrictive for insert to authenticated with check (not public.is_demo_session());
create policy demo_readonly_upd on public.class_stats as restrictive for update to authenticated using (not public.is_demo_session());
create policy demo_readonly_del on public.class_stats as restrictive for delete to authenticated using (not public.is_demo_session());

-- ---------- Pour annuler cette migration ----------
-- (les coefficients et types restent dans evaluations.data, sans effet sur l'ancienne version de l'application)
--   drop table public.class_stats;
--   drop table public.periods;

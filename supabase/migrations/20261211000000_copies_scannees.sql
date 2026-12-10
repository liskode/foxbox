-- Copies scannées rendues aux élèves (PDF individuel par élève, rangé « évaluation/élève/fichier.pdf »).
-- Stockage privé : aucun lien public, seulement des liens temporaires.
-- - Le professeur de l'évaluation (et les co-enseignants qui la voient) lisent les copies ;
--   seuls ceux qui peuvent modifier l'évaluation déposent, remplacent ou suppriment.
-- - Un élève ne lit QUE sa propre copie (son identifiant dans le chemin), et seulement quand le professeur
--   a coché « Copies visibles » pour sa classe (evaluations.data->'copiesVisible'->classe).
-- Aucune nouvelle table : les règles restrictives de la démo sur storage.objects s'appliquent déjà.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('copies', 'copies', false, 20971520, array['application/pdf']);

-- Évaluation lisible par le professeur connecté (la sienne ou celle d'une classe partagée)
create function public.can_read_eval(ev text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from evaluations e
    where e.id = ev and not e.deleted
      and (e.owner_id = auth.uid() or (public.is_teacher() and e.group_ids && array(select public.my_teacher_group_ids())))
  )
$$;

-- Évaluation modifiable par le professeur connecté
create function public.can_edit_eval(ev text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from evaluations e
    where e.id = ev and not e.deleted
      and (e.owner_id = auth.uid() or e.group_ids && array(select public.my_editable_group_ids()))
  )
$$;

-- Copie publiée pour cet élève : il est inscrit dans une classe de l'évaluation dont les copies sont visibles
create function public.copy_visible(ev text, stu uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from evaluations e
    join memberships m on m.group_id = any (e.group_ids) and m.student_id = stu and not m.deleted
    where e.id = ev and not e.deleted
      and coalesce((e.data->'copiesVisible'->>m.group_id)::boolean, false)
  )
$$;

grant execute on function public.can_read_eval(text) to authenticated;
grant execute on function public.can_edit_eval(text) to authenticated;
grant execute on function public.copy_visible(text, uuid) to authenticated;

create policy copies_read on storage.objects for select to authenticated using (
  bucket_id = 'copies' and (
    public.can_read_eval(split_part(name, '/', 1))
    or (split_part(name, '/', 2) = auth.uid()::text and public.copy_visible(split_part(name, '/', 1), auth.uid()))
  )
);
create policy copies_write on storage.objects for insert to authenticated with check (
  bucket_id = 'copies' and public.is_teacher() and public.can_edit_eval(split_part(name, '/', 1)));
create policy copies_update on storage.objects for update to authenticated using (
  bucket_id = 'copies' and public.is_teacher() and public.can_edit_eval(split_part(name, '/', 1)));
create policy copies_delete on storage.objects for delete to authenticated using (
  bucket_id = 'copies' and public.is_teacher() and public.can_edit_eval(split_part(name, '/', 1)));

-- Place occupée par les fichiers (Réglages › Copies scannées), pour les professeurs seulement
create function public.storage_used() returns table (bucket text, bytes bigint) language sql stable security definer set search_path = public, storage as $$
  select o.bucket_id::text, coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint
  from storage.objects o
  where public.is_teacher()
  group by o.bucket_id
$$;
grant execute on function public.storage_used() to authenticated;

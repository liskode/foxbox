-- Accusés de lecture : le professeur voit si l'élève (ou ses parents) a lu ses messages.
-- Lecture seule des marques de lecture de ses élèves et de leurs parents, uniquement pour ses propres échanges :
--   conversation : id = lecteur|professeur|élève|conv (professeur = moi, élève = un de mes élèves)
--   copie :        id = lecteur|eval|évaluation|élève (évaluation que je peux lire, élève = un de mes élèves)
-- Rien d'autre n'est lisible (l'élève et le parent gardent seuls l'écriture de leurs marques).
create policy mr_teacher_read on public.message_reads for select to authenticated using (
  public.is_teacher()
  and split_part(id, '|', 4) <> ''
  and (
    (split_part(id, '|', 4) = 'conv'
      and split_part(id, '|', 2) = auth.uid()::text
      and split_part(id, '|', 3) in (select s::text from public.my_student_ids() s))
    or (split_part(id, '|', 2) = 'eval'
      and split_part(id, '|', 4) in (select s::text from public.my_student_ids() s)
      and public.can_read_eval(split_part(id, '|', 3)))
  )
);

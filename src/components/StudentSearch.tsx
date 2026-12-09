// Recherche rapide d'un élève (nom ou prénom, sans tenir compte des accents) dans toutes les classes actives.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, byName, isClass, isTutoring, type Group, type Student, shortName } from '../lib/db';
import { StudentName } from './Avatar';

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function useAllStudents() {
  return useLiveQuery(async () => {
    // Classes d'abord ; un élève suivi seulement en soutien est rattaché à son groupe de soutien
    const all = (await db.groups.filter((g) => !g.archived).toArray()).sort(
      (a, b) => Number(isTutoring(a)) - Number(isTutoring(b)) || a.name.localeCompare(b.name, 'fr', { numeric: true }),
    );
    const groups = all.filter(isClass);
    const ms = await db.memberships.toArray();
    const byStudent = new Map<string, Group>();
    for (const g of all) for (const m of ms) if (m.groupId === g.id && !byStudent.has(m.studentId)) byStudent.set(m.studentId, g);
    const students = ((await db.students.bulkGet([...byStudent.keys()])).filter(Boolean) as Student[]).sort(byName);
    return { groups, students: students.map((s) => ({ student: s, group: byStudent.get(s.id)! })) };
  }, []);
}

// onPick : choisir l'élève (sinon on ouvre sa fiche) ; groupId : chercher seulement dans cette classe
export function StudentSearch({
  autoFocus = false,
  max = 8,
  onPick,
  groupId,
}: {
  autoFocus?: boolean;
  max?: number;
  onPick?: (s: Student, g: Group) => void;
  groupId?: string;
}) {
  const all = useAllStudents();
  const members = useLiveQuery(async () => (groupId ? new Set((await db.memberships.where('groupId').equals(groupId).toArray()).map((m) => m.studentId)) : null), [groupId]);
  const data = all && { ...all, students: members ? all.students.filter((x) => members.has(x.student.id)) : all.students };
  const [q, setQ] = useState('');
  const nav = useNavigate();
  const words = norm(q).split(/\s+/).filter(Boolean);
  const hits = words.length
    ? (data?.students ?? []).filter(({ student: s }) => words.every((w) => norm(`${s.firstName} ${s.lastName}`).includes(w))).slice(0, max)
    : [];
  const open = (id: string, gid: string) => {
    const hit = data?.students.find((x) => x.student.id === id);
    if (onPick && hit) return onPick(hit.student, hit.group), setQ('');
    nav(`/prof/eleves/${id}?classe=${gid}`);
  };

  return (
    <div className="stack" style={{ gap: 6, position: 'relative' }}>
      <input
        type="search"
        autoFocus={autoFocus}
        placeholder="Nom ou prénom…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && hits[0] && open(hits[0].student.id, hits[0].group.id)}
        onClick={(e) => e.preventDefault()}
        style={{ width: '100%' }}
      />
      {hits.length > 0 && (
        <div className="stack" style={{ gap: 2 }}>
          {hits.map(({ student, group }) => (
            <button
              key={student.id}
              className="btn small ghost"
              style={{ justifyContent: 'space-between', display: 'flex', background: 'var(--paper)' }}
              onClick={(e) => {
                e.preventDefault();
                open(student.id, group.id);
              }}
            >
              <StudentName student={student} size={26} />
              <span className="chip cchip" style={{ background: group.color }}>
                {shortName(group.name)}
              </span>
            </button>
          ))}
        </div>
      )}
      {words.length > 0 && !hits.length && <span className="small muted">Aucun élève trouvé.</span>}
    </div>
  );
}

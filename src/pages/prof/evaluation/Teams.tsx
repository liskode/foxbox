// Évaluation : travail de groupe. Pour chaque classe, on choisit une liste d'équipes (copiée dans l'évaluation, modifiable ici
// sans toucher à la liste de la classe) ; la correction d'une copie vaut alors pour toute l'équipe.
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, groupStudents, byName, shortName, uid, type Evaluation, type Result, type Team } from '../../../lib/db';
import { saveTeams } from '../../../lib/grading';
import { loadRooms } from '../../../lib/rooms';
import { useAuth } from '../../../lib/auth';
import { TeamsEditor, teamsFromPlan } from '../../../components/TeamsEditor';
import { confirmBox } from '../../../components/Dialog';
import { toast } from '../../../components/Toast';
import { Icon } from '../../../components/Icon';

const copy = (teams: Team[]) => teams.map((t) => ({ ...t, id: uid(), studentIds: [...t.studentIds] }));

function ClassTeams({ ev, groupId, results }: { ev: Evaluation; groupId: string; results: Map<string, Result> }) {
  const { session } = useAuth();
  const group = useLiveQuery(() => db.groups.get(groupId), [groupId]);
  const students = useLiveQuery(async () => (await groupStudents(groupId)).sort(byName), [groupId], []);
  const rooms = useLiveQuery(() => loadRooms(session!.id), [session?.id], []);
  const [editing, setEditing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  if (!group) return null;
  const snap = ev.teams?.[groupId];
  const lists = group.teamLists ?? [];
  const plans = (group.seatPlans ?? []).filter((p) => rooms.some((r) => r.id === p.roomId));
  const absent = new Set([...results.values()].filter((r) => r.absent).map((r) => r.studentId));
  const many = ev.groupIds.length > 1;

  const start = async (name: string, teams: Team[]) => {
    await saveTeams(ev, groupId, { name, teams });
    setChoosing(false);
    setEditing(!teams.length);
  };

  if (!snap)
    return (
      <div className="row" style={{ gap: 6 }}>
        {many && <b className="small">{shortName(group.name)} :</b>}
        {!choosing ? (
          <button className="btn small" onClick={() => setChoosing(true)}>
            <Icon name="users" size={15} /> Corriger par groupe
          </button>
        ) : (
          <>
            <span className="small" style={{ fontWeight: 700 }}>
              Équipes :
            </span>
            {lists.map((l) => (
              <button key={l.id} className="btn small" onClick={() => start(l.name, copy(l.teams))}>
                {l.name} <span className="muted">· {l.teams.length}</span>
              </button>
            ))}
            {plans.map((p) => (
              <button
                key={p.id}
                className="btn small ghost"
                title="Une équipe par table de ce plan"
                onClick={() => start(`Tables du plan « ${p.name} »`, teamsFromPlan(rooms.find((r) => r.id === p.roomId)!, p, students.map((s) => s.id)))}
              >
                Tables du plan « {p.name} »
              </button>
            ))}
            <button className="btn small ghost" onClick={() => start('Équipes', [])}>
              Nouvelles équipes
            </button>
            <button className="btn small ghost" onClick={() => setChoosing(false)}>
              Annuler
            </button>
          </>
        )}
      </div>
    );

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 6 }}>
        <span className="tag ok">
          <Icon name="users" size={14} /> Correction par groupe
        </span>
        <span className="small">
          {many && <b>{shortName(group.name)} · </b>}
          {snap.name} · {snap.teams.length} équipe(s)
        </span>
        <button className="btn small" onClick={() => setEditing(!editing)}>
          {editing ? 'Terminé' : 'Modifier les équipes'}
        </button>
        <button
          className="btn small ghost"
          onClick={async () => {
            if (!(await confirmBox('Revenir à une correction élève par élève ? Les notes déjà saisies restent celles de chaque élève.'))) return;
            await saveTeams(ev, groupId, null);
            toast('Correction élève par élève', { undo: () => saveTeams({ ...ev, teams: { ...(ev.teams ?? {}) } }, groupId, snap) });
          }}
        >
          Correction individuelle
        </button>
      </div>
      {editing && (
        <div className="stack" style={{ gap: 6 }}>
          <span className="small muted">
            Ces équipes ne valent que pour cette évaluation (la liste de la classe ne change pas). Un élève qui rejoint une équipe déjà corrigée reçoit sa
            correction ; un élève retiré garde sa note.
          </span>
          <TeamsEditor students={students} teams={snap.teams} absent={absent} onChange={(teams) => saveTeams(ev, groupId, { ...snap, teams })} />
        </div>
      )}
    </div>
  );
}

export function EvalTeams({ ev, results }: { ev: Evaluation; results: Map<string, Result> }) {
  return (
    <div className="panel calm stack" style={{ gap: 8, padding: 10 }}>
      {ev.groupIds.map((gid) => (
        <ClassTeams key={gid} ev={ev} groupId={gid} results={results} />
      ))}
    </div>
  );
}

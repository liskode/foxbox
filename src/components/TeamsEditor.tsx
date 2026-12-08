// Groupes de travail (TP, projets…) : éditeur d'équipes et listes d'équipes d'une classe.
// On clique sur un élève, puis sur l'équipe où le mettre (ou sur « Sans groupe »).
import { useState } from 'react';
import { db, uid, SUBGROUP_COLORS, type Group, type Student, type Team, type TeamList } from '../lib/db';
import { roomTables, type Room, type SeatPlan } from '../lib/rooms';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
import { ask, confirmBox } from './Dialog';
import { toast } from './Toast';

export const teamColor = (i: number) => SUBGROUP_COLORS[i % SUBGROUP_COLORS.length];

// Une équipe par table du plan (élèves de la classe seulement), dans l'ordre de lecture
export function teamsFromPlan(room: Room, plan: SeatPlan, studentIds: string[]): Team[] {
  const ok = new Set(studentIds);
  return roomTables(room)
    .map((t) => t.map((k) => plan.seats[k]).filter((id): id is string => !!id && ok.has(id)))
    .filter((ids) => ids.length)
    .map((ids, i) => ({ id: uid(), name: `Groupe ${i + 1}`, studentIds: ids }));
}

export function TeamsEditor({
  students,
  teams,
  onChange,
  absent,
}: {
  students: Student[];
  teams: Team[];
  onChange: (teams: Team[]) => void;
  absent?: Set<string>;
}) {
  const [pick, setPick] = useState<string | null>(null);
  const byId = new Map(students.map((s) => [s.id, s]));
  const inTeam = new Set(teams.flatMap((t) => t.studentIds));
  const alone = students.filter((s) => !inTeam.has(s.id));

  const moveTo = (teamId: string | null) => {
    if (!pick) return;
    onChange(
      teams.map((t) => ({
        ...t,
        studentIds: t.id === teamId ? [...t.studentIds.filter((x) => x !== pick), pick] : t.studentIds.filter((x) => x !== pick),
      })),
    );
    setPick(null);
  };
  const addTeam = () => {
    const t: Team = { id: uid(), name: `Groupe ${teams.length + 1}`, studentIds: pick ? [pick] : [] };
    onChange([...teams.map((x) => ({ ...x, studentIds: x.studentIds.filter((id) => id !== pick) })), t]);
    setPick(null);
  };

  const chip = (s: Student) => {
    const on = pick === s.id;
    const abs = absent?.has(s.id);
    return (
      <button
        key={s.id}
        onClick={(e) => {
          e.stopPropagation();
          setPick(on ? null : s.id);
        }}
        title={on ? 'Cliquez sur une équipe pour y mettre cet élève' : 'Choisir cet élève pour le changer d’équipe'}
        className="row"
        style={{
          gap: 6,
          flexWrap: 'nowrap',
          border: on ? '2.5px solid var(--ink)' : '1.5px solid var(--muted-line)',
          background: on ? '#fff3c4' : 'var(--paper)',
          borderRadius: 999,
          padding: '2px 10px 2px 2px',
          cursor: 'pointer',
          font: 'inherit',
          fontSize: '0.85rem',
          fontWeight: 700,
          opacity: abs ? 0.5 : 1,
        }}
      >
        <Avatar student={s} size={26} zoom />
        <span style={{ textDecoration: abs ? 'line-through' : 'none' }}>
          {s.firstName} {s.lastName.slice(0, 1)}.
        </span>
      </button>
    );
  };

  const target = (teamId: string | null) =>
    pick
      ? {
          onClick: () => moveTo(teamId),
          style: { cursor: 'pointer', outline: '2px dashed var(--ink)', outlineOffset: 2 },
        }
      : { style: {} };

  return (
    <div className="stack" style={{ gap: 8 }}>
      <span className="small muted">
        {pick ? `Cliquez sur l'équipe où mettre ${byId.get(pick)?.firstName}.` : 'Cliquez sur un élève, puis sur l’équipe où le mettre.'}
      </span>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 8 }}>
        {teams.map((t, i) => {
          const tg = target(t.id);
          return (
            <div key={t.id} className="panel calm stack" onClick={tg.onClick} style={{ gap: 6, padding: 8, borderLeft: `5px solid ${teamColor(i)}`, ...tg.style }}>
              <div className="spread" style={{ flexWrap: 'nowrap' }}>
                <b>
                  {t.name} <span className="muted small">· {t.studentIds.filter((id) => byId.has(id)).length}</span>
                </b>
                <span className="row" style={{ gap: 2, flexWrap: 'nowrap' }}>
                  <button
                    className="btn small ghost"
                    title="Renommer l'équipe"
                    onClick={async (e) => {
                      e.stopPropagation();
                      const name = await ask("Renommer l'équipe", { label: 'Nom', value: t.name });
                      if (name?.trim()) onChange(teams.map((x) => (x.id === t.id ? { ...x, name: name.trim() } : x)));
                    }}
                  >
                    <Icon name="edit" size={14} />
                  </button>
                  <button
                    className="btn small ghost"
                    title="Supprimer l'équipe (ses élèves passent « sans groupe »)"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange(teams.filter((x) => x.id !== t.id));
                    }}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </span>
              </div>
              <div className="row" style={{ gap: 4 }}>
                {t.studentIds.map((id) => byId.get(id)).filter((s): s is Student => !!s).map(chip)}
                {!t.studentIds.some((id) => byId.has(id)) && <span className="small muted">Vide</span>}
              </div>
            </div>
          );
        })}
        <button className="btn ghost" onClick={addTeam} style={{ minHeight: 60 }}>
          + Équipe{pick ? ` avec ${byId.get(pick)?.firstName}` : ''}
        </button>
      </div>
      {(alone.length > 0 || pick) && (
        <div className="panel calm stack" onClick={target(null).onClick} style={{ gap: 6, padding: 8, ...target(null).style }}>
          <b className="small">Sans groupe ({alone.length})</b>
          <div className="row" style={{ gap: 4 }}>
            {alone.map(chip)}
            {!alone.length && <span className="small muted">Cliquez ici pour retirer l'élève de son équipe.</span>}
          </div>
        </div>
      )}
    </div>
  );
}

// Listes de groupes de travail d'une classe (onglet Plan de classe)
export function TeamLists({ group, students, rooms }: { group: Group; students: Student[]; rooms: Room[] }) {
  const lists = group.teamLists ?? [];
  const [openId, setOpenId] = useState<string | null>(null);
  const list = lists.find((l) => l.id === openId);
  const save = (next: TeamList[]) => db.groups.update(group.id, { teamLists: next });
  const plans = (group.seatPlans ?? []).filter((p) => rooms.some((r) => r.id === p.roomId));

  async function create(plan?: SeatPlan) {
    const name = await ask('Nouvelle liste de groupes', { label: 'Nom', value: plan ? plan.name : `Groupes ${lists.length + 1}`, placeholder: 'TP 3, Projet fusée…' });
    if (!name?.trim()) return;
    const room = plan && rooms.find((r) => r.id === plan.roomId);
    const teams = plan && room ? teamsFromPlan(room, plan, students.map((s) => s.id)) : [];
    const l: TeamList = { id: uid(), name: name.trim(), teams, createdAt: Date.now() };
    await save([...lists, l]);
    setOpenId(l.id);
  }

  return (
    <div className="panel stack" style={{ gap: 10 }}>
      <div className="spread">
        <h3 className="panel-title" style={{ margin: 0 }}>
          <Icon name="users" size={16} /> Groupes de travail
        </h3>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn small" onClick={() => create()}>
            + Liste vide
          </button>
          {plans.map((p) => (
            <button key={p.id} className="btn small ghost" title="Une équipe par table de ce plan (modifiable ensuite)" onClick={() => create(p)}>
              + Depuis le plan « {p.name} »
            </button>
          ))}
        </div>
      </div>
      <span className="small muted">
        Équipes de TP, de projet… Une évaluation peut ensuite être corrigée par groupe (onglet « Copie par copie » de l'évaluation).
      </span>
      {lists.length > 0 && (
        <div className="row" style={{ gap: 6 }}>
          {lists.map((l) => (
            <button key={l.id} className={'btn small' + (l.id === openId ? ' primary' : ' ghost')} onClick={() => setOpenId(l.id === openId ? null : l.id)}>
              {l.name} <span className="muted">· {l.teams.length} équipe(s)</span>
            </button>
          ))}
        </div>
      )}
      {list && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn small ghost"
              onClick={async () => {
                const name = await ask('Renommer la liste', { label: 'Nom', value: list.name });
                if (name?.trim()) save(lists.map((l) => (l.id === list.id ? { ...l, name: name.trim() } : l)));
              }}
            >
              Renommer
            </button>
            <button
              className="btn small danger"
              onClick={async () => {
                if (!(await confirmBox(`Supprimer la liste « ${list.name} » ? Les évaluations déjà corrigées par groupe gardent leurs équipes et leurs notes.`))) return;
                const before = lists;
                await save(lists.filter((l) => l.id !== list.id));
                setOpenId(null);
                toast(`Liste « ${list.name} » supprimée`, { undo: () => save(before) });
              }}
            >
              Supprimer
            </button>
          </div>
          <TeamsEditor students={students} teams={list.teams} onChange={(teams) => save(lists.map((l) => (l.id === list.id ? { ...l, teams } : l)))} />
        </div>
      )}
    </div>
  );
}

// Évaluations › Évolution : notes d'une classe au fil de l'année, et celles d'un élève par-dessus.
import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, isClass, shortName, type Student } from '../../../lib/db';
import { useAuth } from '../../../lib/auth';
import { classEvolution, currentPeriod, fmt20 } from '../../../lib/averages';
import { loadClassData, loadPeriods } from '../../../lib/evolution';
import { today } from '../../../lib/dates';
import { EvolutionChart, studentOverlay, type StudentPoint } from '../../../components/EvolutionChart';
import { StudentSearch } from '../../../components/StudentSearch';
import { Avatar } from '../../../components/Avatar';

export function EvolutionTab() {
  const { session } = useAuth();
  const [params, setParams] = useSearchParams();
  const groups = useLiveQuery(
    async () => (await db.groups.filter((g) => isClass(g) && !g.archived).toArray()).sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true })),
    [],
    [],
  );
  const pd = useLiveQuery(() => loadPeriods(session!.id), [session?.id]);
  const gid = params.get('classe') && groups.some((g) => g.id === params.get('classe')) ? params.get('classe')! : groups[0]?.id;
  const sid = params.get('eleve') ?? '';
  const periods = pd?.periods ?? [];
  const view = params.get('periode') && (params.get('periode') === 'year' || periods.some((p) => p.id === params.get('periode'))) ? params.get('periode')! : (currentPeriod(periods, today())?.id ?? 'year');
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v ? next.set(k, v) : next.delete(k));
    setParams(next, { replace: true });
  };

  const data = useLiveQuery(async () => (gid ? loadClassData(gid) : null), [gid]);
  const student = useLiveQuery(async () => (sid ? ((await db.students.get(sid)) ?? null) : null), [sid]);
  const evo = useMemo(() => (data ? classEvolution(data.evals, data.notes, periods) : null), [data, periods]);

  const points: StudentPoint[] | null = useMemo(() => {
    if (!data || !student) return null;
    const m = data.notes.get(student.id) ?? new Map<string, number>();
    return data.evals.filter((e) => m.has(e.id)).map((e) => ({ id: e.id, name: e.name, date: e.date, note20: m.get(e.id)!, coef: e.coef, kind: e.kind }));
  }, [data, student]);
  const overlay = points ? studentOverlay(points, periods) : null;
  const g = groups.find((x) => x.id === gid);
  const shownPeriods = view === 'year' ? periods : periods.filter((p) => p.id === view);

  if (!groups.length) return <div className="muted">Aucune classe.</div>;
  return (
    <div className="stack">
      <div className="panel stack" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 6 }}>
          {groups.map((x) => (
            <button
              key={x.id}
              className={'chip cchip' + (x.id === gid ? '' : ' off')}
              style={{ background: x.color ?? 'var(--paper)' }}
              onClick={() => set({ classe: x.id, eleve: null })}
            >
              {shortName(x.name)}
            </button>
          ))}
        </div>
        <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
          <div style={{ flex: '1 1 260px', maxWidth: 420 }}>
            <StudentSearch key={gid} groupId={gid} max={6} onPick={(s: Student) => set({ eleve: s.id })} />
          </div>
          <label className="row small" style={{ gap: 6, fontWeight: 700 }}>
            Période
            <select value={view} onChange={(e) => set({ periode: e.target.value })} aria-label="Période">
              {periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value="year">Année</option>
            </select>
          </label>
          {student && (
            <button className="btn small ghost" onClick={() => set({ eleve: null })}>
              Classe seule
            </button>
          )}
        </div>
        {pd?.proposed && <span className="small muted">Périodes proposées par défaut (deux semestres) : à confirmer dans Réglages › Découpage de l'année.</span>}
      </div>

      <div className="panel stack" style={{ gap: 12 }}>
        <div className="spread">
          {student ? (
            <span className="row" style={{ gap: 12, flexWrap: 'nowrap' }}>
              <Avatar student={student} size={56} zoom />
              <span className="stack" style={{ gap: 0 }}>
                <b style={{ fontSize: '1.15rem' }}>
                  {student.firstName} {student.lastName}
                </b>
                <span className="small muted">{shortName(g?.name ?? '')}</span>
              </span>
            </span>
          ) : (
            <b className="panel-title" style={{ margin: 0 }}>
              {shortName(g?.name ?? '')} : toute la classe
            </b>
          )}
          <div className="row small" style={{ gap: 16 }}>
            {shownPeriods.map((p) => {
              const cm = evo?.periodStats.find((s) => s.period.id === p.id)?.classMean ?? null;
              const sm = overlay?.means.find((m) => m.periodId === p.id)?.mean ?? null;
              return (
                <span key={p.id}>
                  <b>{p.name}</b> · classe {fmt20(cm)}
                  {student && (
                    <>
                      {' '}
                      · élève <b>{fmt20(sm)}</b>
                    </>
                  )}
                </span>
              );
            })}
          </div>
        </div>
        {evo && (
          <EvolutionChart
            periods={periods}
            view={view}
            evals={evo.evalStats}
            classMeans={evo.periodStats.map((s) => ({ periodId: s.period.id, mean: s.classMean }))}
            student={points ? { points } : undefined}
          />
        )}
      </div>
    </div>
  );
}

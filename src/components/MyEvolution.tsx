// Espace élève : son graphique « Évolution », une classe (matière) à la fois.
// L'élève ne reçoit que sa propre note (result_shares) et les agrégats de sa classe (class_stats) : jamais les notes des autres.
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, shortName, type ClassStat, type Period } from '../lib/db';
import { currentPeriod, fmt20, sortPeriods, type EvalStat } from '../lib/averages';
import { today } from '../lib/dates';
import { EvolutionChart, studentOverlay, type StudentPoint } from './EvolutionChart';

export function MyEvolution({ studentId }: { studentId: string }) {
  const data = useLiveQuery(async () => {
    const [stats, shares, checks] = await Promise.all([
      db.classStats.toArray(),
      db.resultShares.where('studentId').equals(studentId).toArray(),
      db.selfChecks.where('studentId').equals(studentId).toArray(),
    ]);
    // Évaluation à autocorriger : ni sa note ni la répartition de la classe tant que l'autocorrection n'est pas faite
    const done = new Set(checks.filter((c) => c.doneAt).map((c) => c.id));
    const pending = new Set(shares.filter((s) => s.selfCheck && !done.has(s.id)).map((s) => s.evaluationId));
    const ms = await db.memberships.where('studentId').equals(studentId).toArray();
    const gids = [...new Set(stats.map((s) => s.groupId))].filter((g) => ms.some((m) => m.groupId === g));
    const groups = await db.groups.bulkGet(gids);
    return gids
      .map((gid, i) => {
        const rows = stats.filter((s) => s.groupId === gid);
        const evalRows = rows.filter((r) => r.kind === 'eval' && !pending.has(r.evaluationId!));
        const periods: Period[] = sortPeriods(rows.filter((r) => r.kind === 'period').map((r) => ({ id: r.periodId!, name: r.name, start: r.start!, end: r.end! })));
        const evals: EvalStat[] = evalRows.map((r: ClassStat) => ({ id: r.evaluationId!, name: r.name, date: r.date!, coef: r.coef, kind: r.evalKind, mean: r.mean, n: r.n, bins: r.bins ?? [] }));
        const points: StudentPoint[] = evals.flatMap((e) => {
          const sh = shares.find((s) => s.evaluationId === e.id && !s.absent && typeof s.note20 === 'number');
          return sh ? [{ id: e.id, name: e.name, date: e.date, note20: sh.note20!, coef: e.coef, kind: e.kind }] : [];
        });
        const classMeans = rows.filter((r) => r.kind === 'period').map((r) => ({ periodId: r.periodId!, mean: r.mean }));
        return { gid, group: groups[i], periods, evals, points, classMeans };
      })
      .filter((x) => x.periods.length && x.points.length);
  }, [studentId]);
  const [pick, setPick] = useState<Record<string, string>>({});
  if (!data?.length) return null;
  return (
    <>
      {data.map(({ gid, group, periods, evals, points, classMeans }) => {
        const view = pick[gid] ?? currentPeriod(periods, today())?.id ?? 'year';
        const shown = view === 'year' ? periods : periods.filter((p) => p.id === view);
        const mine = studentOverlay(points, periods).means;
        return (
          <div key={gid} className="panel stack" style={{ gap: 12 }}>
            <div className="spread">
              <h2 className="panel-title" style={{ margin: 0 }}>
                Mon évolution{data.length > 1 && group ? ` · ${group.subject || shortName(group.name)}` : ''}
              </h2>
              <select value={view} onChange={(e) => setPick({ ...pick, [gid]: e.target.value })} aria-label="Période">
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value="year">Année</option>
              </select>
            </div>
            <div className="row small" style={{ gap: 16 }}>
              {shown.map((p) => (
                <span key={p.id}>
                  <b>{p.name}</b> · ma moyenne <b>{fmt20(mine.find((m) => m.periodId === p.id)?.mean)}</b> · classe {fmt20(classMeans.find((m) => m.periodId === p.id)?.mean)}
                </span>
              ))}
            </div>
            <EvolutionChart periods={periods} view={view} evals={evals} classMeans={classMeans} student={{ points }} forStudent />
          </div>
        );
      })}
    </>
  );
}

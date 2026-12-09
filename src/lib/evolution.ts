// Onglet Évolution et espace élève : notes d'une classe au fil de l'année, et agrégats publiés pour les élèves.
// Les calculs eux-mêmes sont dans averages.ts (moyennes pondérées, règle des bonus).
import { db, type ClassStat, type Evaluation, type Period } from './db';
import { classEvolution, defaultPeriods, sortPeriods, type EvalInfo } from './averages';
import { dateFor, score, studentsOf } from './grading';
import { canEditGroup } from './access';
import { today } from './dates';
import { liveQuery } from 'dexie';
import { ONLINE } from './supabase';
import { subscribeSync } from './sync';

// Découpage de l'année : le mien ; sinon celui d'un collègue de l'établissement ; sinon la proposition (2 semestres)
export async function loadPeriods(me?: string): Promise<{ periods: Period[]; proposed: boolean }> {
  const all = await db.periods.toArray();
  const mine = all.filter((p) => !p.ownerId || p.ownerId === me);
  const owner = all[0]?.ownerId;
  const list = mine.length ? mine : all.filter((p) => p.ownerId === owner);
  return list.length ? { periods: sortPeriods(list), proposed: false } : { periods: defaultPeriods(today()), proposed: true };
}

// L'élève voit la note (et donc la classe peut voir ses agrégats) : note visible, et copies rendues en autocorrection
export const noteShared = (ev: Evaluation, groupId: string) => ev.visibility.note && (!ev.visibility.selfCheck || !!ev.returned?.[groupId]);

export const evalInfo = (ev: Evaluation, groupId: string): EvalInfo => ({ id: ev.id, name: ev.name, date: dateFor(ev, groupId), coef: ev.coef, kind: ev.kind });

// Notes sur 20 d'une classe (absents et copies non corrigées exclus), évaluation par évaluation
export async function loadClassData(groupId: string, opts: { sharedOnly?: boolean } = {}) {
  const evs = (await db.evaluations.toArray())
    .filter((e) => !e.template && e.groupIds.includes(groupId) && (!opts.sharedOnly || noteShared(e, groupId)))
    .sort((a, b) => dateFor(a, groupId).localeCompare(dateFor(b, groupId)));
  const notes = new Map<string, Map<string, number>>();
  const studentIds = new Set<string>();
  for (const ev of evs) {
    const members = (await studentsOf(ev)).filter((x) => x.groupId === groupId);
    members.forEach((m) => studentIds.add(m.student.id));
    const results = await db.results.bulkGet(members.map((m) => `${ev.id}|${m.student.id}`));
    results.forEach((r, i) => {
      const s = score(ev, r);
      if (!s) return;
      const sid = members[i].student.id;
      if (!notes.has(sid)) notes.set(sid, new Map());
      notes.get(sid)!.set(ev.id, s.note20);
    });
  }
  return { evs, evals: evs.map((e) => evalInfo(e, groupId)), notes };
}

// Agrégats publiés pour les élèves d'une classe : rien d'individuel (moyennes et effectifs par tranche)
export async function buildClassStats(groupId: string, periods: Period[]): Promise<ClassStat[]> {
  const { evals, notes } = await loadClassData(groupId, { sharedOnly: true });
  const { evalStats, periodStats } = classEvolution(evals, notes, periods);
  const now = Date.now();
  return [
    ...evalStats.map(
      (e): ClassStat => ({
        id: `eval|${e.id}|${groupId}`,
        groupId,
        kind: 'eval',
        evaluationId: e.id,
        name: e.name,
        date: e.date,
        coef: e.coef ?? 1,
        evalKind: e.kind ?? 'normale',
        mean: e.mean,
        n: e.n,
        bins: e.bins,
        updatedAt: now,
      }),
    ),
    ...periodStats.map(
      (p): ClassStat => ({
        id: `period|${p.period.id}|${groupId}`,
        groupId,
        kind: 'period',
        periodId: p.period.id,
        name: p.period.name,
        start: p.period.start,
        end: p.period.end,
        mean: p.classMean,
        n: p.students.size,
        updatedAt: now,
      }),
    ),
  ];
}

const same = (a: ClassStat, b: ClassStat) => JSON.stringify({ ...a, updatedAt: 0 }) === JSON.stringify({ ...b, updatedAt: 0 });

// Met à jour les agrégats des classes que je peux modifier ; n'écrit que ce qui a changé
export async function publishClassStats(me: string) {
  const { periods } = await loadPeriods(me);
  const groups = (await db.groups.toArray()).filter((g) => !g.archived && g.kind !== 'soutien' && canEditGroup(g, me));
  for (const g of groups) {
    const next = await buildClassStats(g.id, periods);
    const old = await db.classStats.where('groupId').equals(g.id).toArray();
    const changed = next.filter((s) => {
      const o = old.find((x) => x.id === s.id);
      return !o || !same(o, s);
    });
    const gone = old.filter((o) => !next.some((s) => s.id === o.id)).map((o) => o.id);
    if (changed.length) await db.classStats.bulkPut(changed);
    if (gone.length) await db.classStats.bulkDelete(gone);
  }
}

// Publication automatique (professeur) : quelques secondes après chaque changement de notes, d'évaluations ou de périodes.
// En ligne, on attend la première synchronisation complète pour ne pas publier d'agrégats faits sur des données partielles.
let started: string | null = null;
export function startStatsPublisher(me: string) {
  if (started === me) return;
  started = me;
  let synced = !ONLINE;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let again = false;
  const run = async () => {
    if (running) return void (again = true);
    running = true;
    try {
      await publishClassStats(me);
    } catch (e) {
      console.warn('FoxBox : agrégats de classe non mis à jour', e);
    } finally {
      running = false;
      if (again) (again = false), schedule();
    }
  };
  const schedule = () => {
    if (!synced || started !== me) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(run, 3000);
  };
  subscribeSync((s) => {
    if (!synced && s.lastSync) (synced = true), schedule();
  });
  liveQuery(() => Promise.all([db.evaluations.toArray(), db.results.toArray(), db.periods.toArray(), db.groups.toArray(), db.memberships.toArray()])).subscribe({
    next: schedule,
    error: (e) => console.warn(e),
  });
}

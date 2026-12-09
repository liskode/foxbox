// Moyennes pondérées (coefficients, notes sur 20) et découpage de l'année en périodes.
// C'est le seul endroit où l'on calcule une moyenne : onglet Résultats, onglet Évolution et espace élève s'en servent.
// Fonctions pures (aucun accès à la base) : vérifiées par les tests automatiques.
import type { EvalKind, Period } from './db';

export interface Grade {
  id: string; // évaluation
  note20: number;
  coef?: number;
  kind?: EvalKind;
}

export const coefOf = (g: { coef?: number }) => (g.coef && g.coef > 0 ? g.coef : 1);
export const kindOf = (k?: EvalKind): EvalKind => k ?? 'normale';
export const KIND_LABELS: Record<EvalKind, string> = { normale: 'Normale', bonus: 'Bonus', formative: 'Formative' };

export interface Average {
  mean: number | null; // non arrondie (arrondir seulement à l'affichage)
  counted: Set<string>; // évaluations comptées
  ignoredBonus: Set<string>; // bonus « non comptés » pour cet élève
}

const EPS = 1e-9;

// Moyenne d'un élève sur une période.
// - Normale : compte toujours, avec son coefficient.
// - Formative : jamais comptée.
// - Bonus : on part de la moyenne des seules notes normales ; on prend les bonus du meilleur au moins bon ;
//   un bonus compte s'il est strictement supérieur à la moyenne du moment (qu'on recalcule alors, coefficients compris) ;
//   au premier bonus qui ne l'est pas, on s'arrête : lui et les suivants ne comptent pas.
//   Sans aucune note normale, tous les bonus comptent.
export function weightedAverage(grades: Grade[]): Average {
  const counted = new Set<string>();
  const ignoredBonus = new Set<string>();
  let sum = 0;
  let weight = 0;
  const add = (g: Grade) => {
    sum += g.note20 * coefOf(g);
    weight += coefOf(g);
    counted.add(g.id);
  };
  const normal = grades.filter((g) => kindOf(g.kind) === 'normale');
  const bonus = grades.filter((g) => kindOf(g.kind) === 'bonus').sort((a, b) => b.note20 - a.note20 || coefOf(b) - coefOf(a));
  normal.forEach(add);
  if (!normal.length) bonus.forEach(add);
  else {
    let stopped = false;
    for (const b of bonus) {
      if (!stopped && b.note20 > sum / weight + EPS) add(b);
      else {
        stopped = true;
        ignoredBonus.add(b.id);
      }
    }
  }
  return { mean: weight ? sum / weight : null, counted, ignoredBonus };
}

export const round1 = (x: number) => Math.round(x * 10) / 10;
export const fmt20 = (x: number | null | undefined) => (x === null || x === undefined ? '—' : String(round1(x)).replace('.', ','));

// ---------------------------------------------------------------- Périodes

export const sortPeriods = (ps: Period[]) => [...ps].sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
export const periodOf = (ps: Period[], date: string) => ps.find((p) => p.start <= date && date <= p.end);

// Année scolaire en cours (à partir d'août) : « 2026-2027 »
export function schoolYearOf(day: string) {
  const [y, m] = day.split('-').map(Number);
  const first = m >= 8 ? y : y - 1;
  return `${first}-${first + 1}`;
}

// Proposition de départ : deux semestres (dates à confirmer dans les Réglages)
export function defaultPeriods(day: string): Period[] {
  const first = Number(schoolYearOf(day).slice(0, 4));
  return [
    { id: 'S1', name: 'S1', start: `${first}-09-01`, end: `${first + 1}-01-31` },
    { id: 'S2', name: 'S2', start: `${first + 1}-02-01`, end: `${first + 1}-07-04` },
  ];
}

// Période en cours : celle qui contient la date ; sinon la dernière commencée ; sinon la première
export function currentPeriod(ps: Period[], day: string): Period | undefined {
  const s = sortPeriods(ps);
  return periodOf(s, day) ?? s.filter((p) => p.start <= day).pop() ?? s[0];
}

const nextDay = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
};

// Contrôles du découpage : dates manquantes ou inversées, chevauchements (bloquants), trous entre périodes (signalés)
export function checkPeriods(ps: Period[]) {
  const invalid = ps.filter((p) => !p.start || !p.end || p.end < p.start);
  const s = sortPeriods(ps.filter((p) => !invalid.includes(p)));
  const overlaps: [Period, Period][] = [];
  const gaps: { after: Period; before: Period }[] = [];
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1];
    const b = s[i];
    if (b.start <= a.end) overlaps.push([a, b]);
    else if (nextDay(a.end) !== b.start) gaps.push({ after: a, before: b });
  }
  return { invalid, overlaps, gaps, ok: !invalid.length && !overlaps.length };
}

// ---------------------------------------------------------------- Classe : évaluations et moyennes par période

export interface EvalInfo {
  id: string;
  name: string;
  date: string; // date dans la classe
  coef?: number;
  kind?: EvalKind;
}

export interface EvalStat extends EvalInfo {
  mean: number | null;
  n: number;
  bins: number[]; // effectifs par tranche de BIN_WIDTH points, de 0 à 20 (20/20 compte dans la dernière tranche)
}

// Largeur des tranches des pyramides (en points sur 20) : 1, 2 ou 4
export const BIN_WIDTH = 2;
export const binOf = (note20: number, width = BIN_WIDTH) => Math.max(0, Math.min(20 / width - 1, Math.floor(note20 / width)));
export const binLabel = (i: number, count: number) => {
  const w = 20 / count;
  return `${String(i * w)}–${String((i + 1) * w)}`;
};

export function evalStat(e: EvalInfo, notes: number[]): EvalStat {
  const bins: number[] = new Array(20 / BIN_WIDTH).fill(0);
  notes.forEach((n) => bins[binOf(n)]++);
  return { ...e, n: notes.length, bins, mean: notes.length ? notes.reduce((a, b) => a + b, 0) / notes.length : null };
}

export interface PeriodStat {
  period: Period;
  classMean: number | null; // moyenne des moyennes des élèves
  students: Map<string, Average>;
}

// notes : élève → (évaluation → note sur 20) ; absents et copies non corrigées n'y figurent pas
export function classEvolution(evals: EvalInfo[], notes: Map<string, Map<string, number>>, periods: Period[]) {
  const evalStats = evals.map((e) =>
    evalStat(
      e,
      [...notes.values()].map((m) => m.get(e.id)).filter((x): x is number => x !== undefined),
    ),
  );
  const periodStats: PeriodStat[] = sortPeriods(periods).map((period) => {
    const inside = evals.filter((e) => period.start <= e.date && e.date <= period.end);
    const students = new Map<string, Average>();
    for (const [sid, m] of notes) {
      const grades = inside.filter((e) => m.has(e.id)).map((e) => ({ id: e.id, note20: m.get(e.id)!, coef: e.coef, kind: e.kind }));
      if (grades.length) students.set(sid, weightedAverage(grades));
    }
    const means = [...students.values()].map((a) => a.mean).filter((x): x is number => x !== null);
    return { period, students, classMean: means.length ? means.reduce((a, b) => a + b, 0) / means.length : null };
  });
  return { evalStats, periodStats };
}

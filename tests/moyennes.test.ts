// Moyennes pondérées, règle des bonus et découpage de l'année
import { describe, expect, it } from 'vitest';
import { BIN_WIDTH, binOf, checkPeriods, classEvolution, currentPeriod, defaultPeriods, weightedAverage, type Grade } from '../src/lib/averages';

const n = (id: string, note20: number, coef = 1): Grade => ({ id, note20, coef, kind: 'normale' });
const b = (id: string, note20: number, coef = 1): Grade => ({ id, note20, coef, kind: 'bonus' });
const f = (id: string, note20: number): Grade => ({ id, note20, kind: 'formative' });

describe('Moyenne pondérée', () => {
  it('tient compte des coefficients (décimaux compris)', () => {
    expect(weightedAverage([n('a', 10, 1), n('b', 16, 2)]).mean).toBe(14);
    expect(weightedAverage([n('a', 8, 0.5), n('b', 14, 1.5)]).mean).toBe(12.5);
  });
  it('coefficient absent = 1, type absent = normale', () => {
    expect(weightedAverage([{ id: 'a', note20: 10 }, { id: 'b', note20: 14 }]).mean).toBe(12);
  });
  it('ne compte jamais une formative', () => {
    const a = weightedAverage([n('a', 10), f('f', 20)]);
    expect(a.mean).toBe(10);
    expect(a.counted.has('f')).toBe(false);
  });
  it('sans note : pas de moyenne', () => {
    expect(weightedAverage([]).mean).toBeNull();
    expect(weightedAverage([f('f', 12)]).mean).toBeNull();
  });
});

describe('Règle des bonus', () => {
  it('un bonus supérieur à la moyenne compte, un bonus inférieur non', () => {
    expect(weightedAverage([n('a', 10), b('x', 16)]).mean).toBe(13);
    const low = weightedAverage([n('a', 10), b('y', 8)]);
    expect(low.mean).toBe(10);
    expect([...low.ignoredBonus]).toEqual(['y']);
  });
  it('plusieurs bonus : du meilleur au moins bon, en recalculant la moyenne, arrêt au premier qui ne l’améliore pas', () => {
    // normales : 10 → bonus 18 compte (moyenne 14) → bonus 15 compte (14,33) → bonus 14 ne compte pas → 20 avant lui, 12 après : 12 ne compte pas non plus
    const a = weightedAverage([n('a', 10), b('b14', 14), b('b18', 18), b('b12', 12), b('b15', 15)]);
    expect(a.mean).toBeCloseTo(43 / 3, 10);
    expect([...a.counted].sort()).toEqual(['a', 'b15', 'b18']);
    expect([...a.ignoredBonus].sort()).toEqual(['b12', 'b14']);
  });
  it('le coefficient d’un bonus compte dans la moyenne recalculée', () => {
    // 10 (coef 1) + bonus 16 coef 2 → (10 + 32) / 3 = 14 ; bonus 15 > 14 → (42 + 15) / 4 = 14,25
    const a = weightedAverage([n('a', 10), b('x', 16, 2), b('y', 15)]);
    expect(a.mean).toBe(14.25);
    expect(a.ignoredBonus.size).toBe(0);
  });
  it('un bonus égal à la moyenne ne compte pas (strictement supérieur exigé), ni ceux qui suivent', () => {
    const a = weightedAverage([n('a', 12), n('b', 14), b('egal', 13), b('bas', 11)]);
    expect(a.mean).toBe(13);
    expect([...a.ignoredBonus].sort()).toEqual(['bas', 'egal']);
  });
  it('égalité malgré les arrondis de calcul (0,1 + 0,2…)', () => {
    const a = weightedAverage([n('a', 10.1), n('b', 10.2), b('egal', 10.15)]);
    expect(a.ignoredBonus.has('egal')).toBe(true);
  });
  it('sans aucune note normale, tous les bonus comptent', () => {
    const a = weightedAverage([b('x', 6), b('y', 14, 3), f('f', 20)]);
    expect(a.mean).toBe(12);
    expect(a.ignoredBonus.size).toBe(0);
  });
});

describe('Tranches des pyramides', () => {
  it('range chaque note dans sa tranche ; 20/20 va dans la dernière', () => {
    expect([0, 0.9, 1, 12.5, 19.9, 20].map((n) => binOf(n, 1))).toEqual([0, 0, 1, 12, 19, 19]);
    expect([0, 3.9, 4, 16, 20].map((n) => binOf(n, 4))).toEqual([0, 0, 1, 4, 4]);
  });
});

describe('Périodes', () => {
  const p = (id: string, start: string, end: string) => ({ id, name: id, start, end });
  it('propose deux semestres pour l’année en cours', () => {
    expect(defaultPeriods('2026-12-09').map((x) => [x.start, x.end])).toEqual([
      ['2026-09-01', '2027-01-31'],
      ['2027-02-01', '2027-07-04'],
    ]);
  });
  it('refuse les chevauchements et signale les trous', () => {
    expect(checkPeriods([p('T1', '2026-09-01', '2026-11-30'), p('T2', '2026-12-01', '2027-03-01')]).ok).toBe(true);
    const c = checkPeriods([p('T1', '2026-09-01', '2026-12-05'), p('T2', '2026-12-01', '2027-03-01'), p('T3', '2027-03-10', '2027-07-01')]);
    expect(c.ok).toBe(false);
    expect(c.overlaps.map(([a, z]) => a.id + z.id)).toEqual(['T1T2']);
    expect(c.gaps.map((g) => g.after.id + g.before.id)).toEqual(['T2T3']);
    expect(checkPeriods([p('X', '2027-01-01', '2026-01-01')]).invalid.length).toBe(1);
  });
  it('période en cours', () => {
    const ps = [p('S2', '2027-02-01', '2027-07-04'), p('S1', '2026-09-01', '2027-01-31')];
    expect(currentPeriod(ps, '2026-12-09')?.id).toBe('S1');
    expect(currentPeriod(ps, '2027-08-15')?.id).toBe('S2');
    expect(currentPeriod(ps, '2026-08-15')?.id).toBe('S1');
  });
});

describe('Évolution d’une classe', () => {
  it('effectifs par tranche, moyenne de classe = moyenne des moyennes des élèves, par période', () => {
    const evals = [
      { id: 'e1', name: 'DS1', date: '2026-10-01', coef: 2 },
      { id: 'e2', name: 'TP', date: '2026-11-01', kind: 'bonus' as const },
      { id: 'e3', name: 'DS2', date: '2027-03-01' },
    ];
    const notes = new Map([
      ['s1', new Map([['e1', 8], ['e2', 16], ['e3', 20]])],
      ['s2', new Map([['e1', 12], ['e2', 4]])], // absent au DS2
    ]);
    const ps = [{ id: 'S1', name: 'S1', start: '2026-09-01', end: '2027-01-31' }, { id: 'S2', name: 'S2', start: '2027-02-01', end: '2027-07-04' }];
    const { evalStats, periodStats } = classEvolution(evals, notes, ps);
    expect(evalStats[0].bins.length).toBe(20 / BIN_WIDTH);
    expect(evalStats[0].bins.reduce((a, x) => a + x, 0)).toBe(2);
    expect(evalStats[0].bins[binOf(8)]).toBe(1);
    expect(evalStats[0].bins[binOf(12)]).toBe(1);
    expect(evalStats[0].mean).toBe(10);
    expect(evalStats[2].n).toBe(1);
    // s1 : (8×2 + 16) / 3 ; s2 : bonus 4 non compté → 12
    expect(periodStats[0].students.get('s1')!.mean).toBeCloseTo(32 / 3, 10);
    expect(periodStats[0].students.get('s2')!.ignoredBonus.has('e2')).toBe(true);
    expect(periodStats[0].classMean).toBeCloseTo((32 / 3 + 12) / 2, 10);
    expect(periodStats[1].classMean).toBe(20);
  });
});

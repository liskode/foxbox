// Réglages : découpage de l'année scolaire en périodes (semestres, trimestres…), un seul pour l'établissement.
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, uid, type Period } from '../lib/db';
import { useAuth } from '../lib/auth';
import { checkPeriods, schoolYearOf, sortPeriods } from '../lib/averages';
import { loadPeriods } from '../lib/evolution';
import { frDate, today } from '../lib/dates';
import { toast } from './Toast';
import { Icon } from './Icon';

function preset(kind: 'annee' | 'semestres' | 'trimestres'): Period[] {
  const y = Number(schoolYearOf(today()).slice(0, 4));
  const z = y + 1;
  const p = (name: string, start: string, end: string): Period => ({ id: uid(), name, start, end });
  if (kind === 'annee') return [p('Année', `${y}-09-01`, `${z}-07-04`)];
  if (kind === 'semestres') return [p('S1', `${y}-09-01`, `${z}-01-31`), p('S2', `${z}-02-01`, `${z}-07-04`)];
  return [p('T1', `${y}-09-01`, `${y}-11-30`), p('T2', `${y}-12-01`, `${z}-02-28`), p('T3', `${z}-03-01`, `${z}-07-04`)];
}

const dayBefore = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
};
const dayAfter = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
};

export function PeriodsPanel() {
  const { session } = useAuth();
  const me = session!.id;
  const saved = useLiveQuery(() => loadPeriods(me), [me]);
  const [draft, setDraft] = useState<Period[] | null>(null);
  useEffect(() => {
    if (saved && !draft) setDraft(saved.periods.map((p) => ({ ...p })));
  }, [saved, draft]);
  if (!saved || !draft) return null;

  const check = checkPeriods(draft);
  const dirty = saved.proposed || JSON.stringify(sortPeriods(draft)) !== JSON.stringify(saved.periods);
  const set = (i: number, patch: Partial<Period>) => setDraft(draft.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const othersOnly = !saved.proposed && saved.periods.some((p) => p.ownerId && p.ownerId !== me);

  async function save() {
    if (!check.ok) return;
    const before = await db.periods.toArray();
    const mine = before.filter((p) => !p.ownerId || p.ownerId === me);
    // Identifiants uniques (la proposition de départ a des identifiants provisoires « S1 », « S2 »)
    const next = sortPeriods(draft!).map((p) => ({ ...p, id: mine.some((m) => m.id === p.id) ? p.id : uid(), ownerId: me, name: p.name.trim() || 'Période' }));
    await db.periods.bulkDelete(mine.filter((m) => !next.some((n) => n.id === m.id)).map((m) => m.id));
    await db.periods.bulkPut(next);
    setDraft(next);
    toast('Découpage de l’année enregistré', {
      undo: async () => {
        await db.periods.bulkDelete(next.map((n) => n.id));
        await db.periods.bulkPut(mine);
        setDraft(null);
      },
    });
  }

  return (
    <div className="panel stack" style={{ gap: 8 }}>
      <h3 className="panel-title">
        <Icon name="calendar" size={16} /> Découpage de l'année
      </h3>
      <span className="small muted">
        Périodes de l'année scolaire (semestres, trimestres…), les mêmes pour toutes les classes. Une évaluation appartient à la période qui contient sa date dans
        la classe. Elles servent aux moyennes et au graphique « Évolution ».
      </span>
      {saved.proposed && <div className="notice small">Proposition de départ : deux semestres. Vérifiez les dates puis enregistrez.</div>}
      {othersOnly && <div className="small muted">Découpage repris d'un collègue de l'établissement : enregistrez pour avoir le vôtre.</div>}
      <div className="row" style={{ gap: 8 }}>
        <span className="small muted">Partir de :</span>
        <button className="btn small ghost" onClick={() => setDraft(preset('annee'))}>
          Année entière
        </button>
        <button className="btn small ghost" onClick={() => setDraft(preset('semestres'))}>
          2 semestres
        </button>
        <button className="btn small ghost" onClick={() => setDraft(preset('trimestres'))}>
          3 trimestres
        </button>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        {draft.map((p, i) => {
          const bad = check.invalid.includes(p) || check.overlaps.some(([a, b]) => a === p || b === p);
          return (
            <div key={p.id} className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <input value={p.name} onChange={(e) => set(i, { name: e.target.value })} aria-label="Nom de la période" style={{ width: 90 }} />
              <label className="row small" style={{ gap: 4 }}>
                du
                <input type="date" value={p.start} onChange={(e) => set(i, { start: e.target.value })} style={bad ? { borderColor: 'var(--bad)' } : undefined} />
              </label>
              <label className="row small" style={{ gap: 4 }}>
                au
                <input type="date" value={p.end} onChange={(e) => set(i, { end: e.target.value })} style={bad ? { borderColor: 'var(--bad)' } : undefined} />
              </label>
              <button className="btn small ghost" title="Retirer cette période" onClick={() => setDraft(draft.filter((_, j) => j !== i))}>
                <Icon name="x" size={14} />
              </button>
            </div>
          );
        })}
      </div>
      <div className="row" style={{ gap: 8 }}>
        <button
          className="btn small"
          onClick={() => {
            const last = sortPeriods(draft).pop();
            const start = last?.end ? dayAfter(last.end) : `${schoolYearOf(today()).slice(0, 4)}-09-01`;
            setDraft([...draft, { id: uid(), name: `P${draft.length + 1}`, start, end: start }]);
          }}
        >
          + Période
        </button>
        <button className="btn primary small" disabled={!check.ok || !draft.length || !dirty} onClick={save}>
          Enregistrer
        </button>
      </div>
      {check.invalid.map((p) => (
        <span key={p.id} className="tag bad" style={{ whiteSpace: 'normal' }}>
          {p.name || 'Période'} : dates manquantes ou fin avant le début
        </span>
      ))}
      {check.overlaps.map(([a, b]) => (
        <span key={a.id + b.id} className="tag bad" style={{ whiteSpace: 'normal' }}>
          {a.name} et {b.name} se chevauchent : {b.name} doit commencer après le {frDate(a.end)}
        </span>
      ))}
      {check.gaps.map(({ after, before }) => (
        <span key={after.id + before.id} className="tag warn" style={{ whiteSpace: 'normal' }}>
          Trou entre {after.name} et {before.name} : du {frDate(dayAfter(after.end))} au {frDate(dayBefore(before.start))}, les évaluations ne comptent dans
          aucune période
        </span>
      ))}
    </div>
  );
}

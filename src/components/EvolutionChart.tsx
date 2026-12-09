// Graphique « Évolution » : notes sur 20 au fil des dates d'une période (ou de l'année).
// - Classe : pour chaque évaluation, une petite pyramide grise (effectifs par tranche de points) ; moyenne de la classe en pointillés gris.
// - Élève : un disque par note (surface proportionnelle au coefficient) relié par sa courbe ; sa moyenne en pointillés bleus.
//   Bonus : contour pointillé ; bonus non compté : disque grisé ; formative : disque vide, pointillé, gris, hors de la courbe.
// SVG fait main (aucune bibliothèque), redessiné à la largeur disponible (lisible sur téléphone).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { EvalKind, Period } from '../lib/db';
import { BIN_WIDTH, binLabel, coefOf, fmt20, kindOf, KIND_LABELS, periodOf, weightedAverage, type EvalStat } from '../lib/averages';
import { frDate } from '../lib/dates';
import { KindHelp } from './KindHelp';

export interface StudentPoint {
  id: string; // évaluation
  name: string;
  date: string;
  note20: number;
  coef?: number;
  kind?: EvalKind;
}
export interface PeriodMean {
  periodId: string;
  mean: number | null;
}

// Moyennes d'un élève par période, et bonus non comptés (même calcul partout : weightedAverage)
export function studentOverlay(points: StudentPoint[], periods: Period[]) {
  const ignored = new Set<string>();
  const means: PeriodMean[] = periods.map((p) => {
    const a = weightedAverage(points.filter((x) => periodOf([p], x.date)).map((x) => ({ id: x.id, note20: x.note20, coef: x.coef, kind: x.kind })));
    a.ignoredBonus.forEach((id) => ignored.add(id));
    return { periodId: p.id, mean: a.mean };
  });
  return { means, ignored };
}

const C = {
  bin: '#d6d3cc',
  binHover: '#bdb9b0',
  classMean: '#8d897f',
  grid: '#00000014',
  axis: '#7a776f',
  disk: '#a9d0f5',
  line: '#1d4f91',
  studentMean: '#2f7bd9',
  ignored: '#d4d4d4',
  formative: '#9aa3ad',
};

const day = (iso: string) => Math.round(new Date(`${iso}T12:00:00`).getTime() / 86400000);
const radius = (coef?: number) => Math.max(3.5, Math.min(14, 5.5 * Math.sqrt(coefOf({ coef }))));

type Sel = { kind: 'eval' | 'point'; id: string } | null;

export function EvolutionChart({
  periods,
  view,
  evals,
  classMeans,
  student,
  forStudent = false,
}: {
  forStudent?: boolean; // espace élève : explications à la 2e personne
  periods: Period[];
  view: string; // identifiant de période, ou « year »
  evals: EvalStat[];
  classMeans: PeriodMean[];
  student?: { points: StudentPoint[] };
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [sel, setSel] = useState<Sel>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const shown = view === 'year' ? periods : periods.filter((p) => p.id === view);
  if (!shown.length) return <div className="small muted">Aucune période définie (Réglages › Découpage de l'année).</div>;
  const from = shown.map((p) => p.start).sort()[0];
  const to = shown.map((p) => p.end).sort().pop()!;
  const inRange = (d: string) => from <= d && d <= to;
  const evs = evals.filter((e) => inRange(e.date));
  const overlay = student ? studentOverlay(student.points, periods) : null;
  const pts = (student?.points ?? []).filter((p) => inRange(p.date)).sort((a, b) => a.date.localeCompare(b.date));

  const phone = width < 520;
  const H = phone ? 250 : 300;
  const M = { l: 30, r: 12, t: view === 'year' ? 22 : 12, b: 26 };
  const pw = width - M.l - M.r;
  const ph = H - M.t - M.b;
  const d0 = day(from);
  const d1 = Math.max(day(to), d0 + 1);
  const x = (iso: string) => M.l + ((day(iso) - d0) / (d1 - d0)) * pw;
  const y = (v: number) => M.t + ((20 - v) / 20) * ph;
  const maxBin = Math.max(1, ...evs.flatMap((e) => e.bins));
  // Largeur maximale d'une pyramide : 72 px (56 sur téléphone), moins si deux évaluations sont très proches
  const xs = [...new Set(evs.map((e) => x(e.date)))].sort((a, b) => a - b);
  const minGap = xs.slice(1).reduce((m, v, i) => Math.min(m, v - xs[i]), Infinity);
  const barMax = Math.max(20, Math.min(phone ? 56 : 72, minGap * 1.6));

  // Mois (1er de chaque mois) ; un sur deux si la place manque
  const months: string[] = [];
  {
    const [y0, m0] = from.split('-').map(Number);
    for (let i = 0; i < 24; i++) {
      const yy = y0 + Math.floor((m0 - 1 + i) / 12);
      const mm = ((m0 - 1 + i) % 12) + 1;
      const iso = `${yy}-${String(mm).padStart(2, '0')}-01`;
      if (iso > to) break;
      if (iso >= from) months.push(iso);
    }
  }
  const step = pw / Math.max(1, months.length) < 34 ? 2 : 1;

  const evalById = new Map(evs.map((e) => [e.id, e]));
  const ptById = new Map(pts.map((p) => [p.id, p]));
  const meanSegs = (means: PeriodMean[]) =>
    shown
      .map((p) => ({ p, mean: means.find((m) => m.periodId === p.id)?.mean ?? null }))
      .filter((s): s is { p: Period; mean: number } => s.mean !== null);

  const curve = pts.filter((p) => kindOf(p.kind) !== 'formative');
  const tip = tooltip();

  function tooltip(): { x: number; content: ReactNode } | null {
    if (!sel) return null;
    const e = evalById.get(sel.id);
    const p = ptById.get(sel.id);
    if (sel.kind === 'eval' && e)
      return {
        x: x(e.date),
        content: (
          <>
            <b>{e.name}</b>
            <div className="muted">
              {frDate(e.date)}
              {coefOf(e) !== 1 && ` · coef ${String(coefOf(e)).replace('.', ',')}`}
              {kindOf(e.kind) !== 'normale' && ` · ${KIND_LABELS[kindOf(e.kind)].toLowerCase()}`}
            </div>
            <div>
              Moyenne de la classe : <b>{fmt20(e.mean)}</b> ({e.n} copie{e.n > 1 ? 's' : ''})
            </div>
            <div className="muted">
              {e.bins
                .map((b, i) => (b ? `${binLabel(i, e.bins.length)} : ${b}` : ''))
                .filter(Boolean)
                .join(' · ')}
            </div>
            {p && (
              <div>
                Note de l'élève : <b>{fmt20(p.note20)}</b>
              </div>
            )}
          </>
        ),
      };
    if (sel.kind === 'point' && p) {
      const k = kindOf(p.kind);
      return {
        x: x(p.date),
        content: (
          <>
            <b>{p.name}</b>
            <div className="muted">
              {frDate(p.date)} · coef {String(coefOf(p)).replace('.', ',')}
              {k !== 'normale' && ` · ${KIND_LABELS[k].toLowerCase()}`}
            </div>
            <div>
              Note : <b>{fmt20(p.note20)}</b>
              {e && <span className="muted"> · classe {fmt20(e.mean)}</span>}
            </div>
            {k === 'bonus' && <div className="muted">{overlay?.ignored.has(p.id) ? 'Bonus non compté : il n’améliorait pas la moyenne' : 'Bonus compté'}</div>}
            {k === 'formative' && <div className="muted">Formative : ne compte pas dans la moyenne</div>}
          </>
        ),
      };
    }
    return null;
  }

  return (
    <div className="stack" style={{ gap: 8 }}>
      <div ref={wrap} style={{ position: 'relative', width: '100%' }} onMouseLeave={() => setSel(null)}>
        <svg width={width} height={H} role="img" aria-label="Évolution des notes sur 20" style={{ display: 'block', touchAction: 'manipulation' }} onClick={() => setSel(null)}>
          {/* Quadrillage : une ligne tous les 4 points */}
          {[0, 4, 8, 12, 16, 20].map((v) => (
            <g key={v}>
              <line x1={M.l} x2={M.l + pw} y1={y(v)} y2={y(v)} stroke={C.grid} />
              <text x={M.l - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill={C.axis}>
                {v}
              </text>
            </g>
          ))}
          {months.map((m, i) =>
            i % step ? null : (
              <text key={m} x={x(m)} y={H - 8} textAnchor="start" fontSize={11} fill={C.axis}>
                {new Date(`${m}T12:00:00`).toLocaleDateString('fr-FR', { month: 'short' })}
              </text>
            ),
          )}
          {/* Vue « Année » : séparation et nom des périodes */}
          {view === 'year' &&
            shown.map((p, i) => (
              <g key={p.id}>
                {i > 0 && <line x1={x(p.start)} x2={x(p.start)} y1={M.t - 14} y2={M.t + ph} stroke="#00000030" strokeDasharray="2 3" />}
                <text x={(x(p.start) + x(p.end)) / 2} y={12} textAnchor="middle" fontSize={11} fontWeight={800} fill={C.axis}>
                  {p.name}
                </text>
              </g>
            ))}
          {/* Classe : pyramides des effectifs */}
          {evs.map((e) => {
            const cx = x(e.date);
            const on = sel?.id === e.id;
            return (
              <g
                key={e.id}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setSel({ kind: 'eval', id: e.id })}
                onClick={(ev) => (ev.stopPropagation(), setSel({ kind: 'eval', id: e.id }))}
              >
                <rect x={cx - barMax / 2 - 4} y={M.t} width={barMax + 8} height={ph} fill="transparent" />
                {e.bins.map((b, i) => {
                  if (!b) return null;
                  const w = 20 / e.bins.length; // largeur d'une tranche, en points
                  const len = Math.max(4, (b / maxBin) * barMax);
                  // Tranches collées les unes aux autres : la pyramide forme un seul bloc continu
                  return <rect key={i} x={cx - len / 2} y={y((i + 1) * w)} width={len} height={y(i * w) - y((i + 1) * w)} fill={on ? C.binHover : C.bin} fillOpacity={0.85} />;
                })}
              </g>
            );
          })}
          {/* Moyennes de la classe (un segment par période) */}
          {meanSegs(classMeans).map(({ p, mean }) => (
            <line key={'c' + p.id} x1={x(p.start)} x2={x(p.end)} y1={y(mean)} y2={y(mean)} stroke={C.classMean} strokeWidth={2} strokeDasharray="6 4" />
          ))}
          {/* Élève */}
          {overlay &&
            meanSegs(overlay.means).map(({ p, mean }) => (
              <line key={'s' + p.id} x1={x(p.start)} x2={x(p.end)} y1={y(mean)} y2={y(mean)} stroke={C.studentMean} strokeWidth={2} strokeDasharray="6 4" />
            ))}
          {curve.length > 1 && (
            <polyline points={curve.map((p) => `${x(p.date)},${y(p.note20)}`).join(' ')} fill="none" stroke={C.line} strokeWidth={2} strokeLinejoin="round" />
          )}
          {pts.map((p) => {
            const k = kindOf(p.kind);
            const ign = overlay?.ignored.has(p.id);
            const r = radius(p.coef);
            const fill = k === 'formative' ? '#ffffff' : ign ? C.ignored : C.disk;
            const stroke = k === 'formative' ? C.formative : ign ? '#9a9a9a' : C.line;
            return (
              <g
                key={p.id}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setSel({ kind: 'point', id: p.id })}
                onClick={(ev) => (ev.stopPropagation(), setSel({ kind: 'point', id: p.id }))}
              >
                <circle cx={x(p.date)} cy={y(p.note20)} r={Math.max(r, 10)} fill="transparent" />
                <circle
                  cx={x(p.date)}
                  cy={y(p.note20)}
                  r={r}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={sel?.id === p.id ? 2.5 : 1.5}
                  strokeDasharray={k === 'normale' ? undefined : '3 2'}
                />
              </g>
            );
          })}
        </svg>
        {tip && (
          <div
            className="panel pop small"
            style={{
              position: 'absolute',
              top: 4,
              left: Math.max(0, Math.min(width - 240, tip.x + 12 > width - 240 ? tip.x - 252 : tip.x + 12)),
              width: 240,
              padding: '8px 12px',
              pointerEvents: 'none',
              zIndex: 5,
            }}
          >
            {tip.content}
          </div>
        )}
        {!evs.length && !pts.length && (
          <div className="small muted" style={{ position: 'absolute', top: H / 2 - 10, width: '100%', textAlign: 'center' }}>
            Aucune note sur cette période.
          </div>
        )}
      </div>
      <Legend student={!!student} forStudent={forStudent} />
      <details>
        <summary className="small" style={{ cursor: 'pointer', fontWeight: 700 }}>
          Voir en tableau
        </summary>
        <table className="list small" style={{ marginTop: 6 }}>
          <thead>
            <tr>
              <th>Date</th>
              <th>Évaluation</th>
              <th>Coef</th>
              <th>Type</th>
              <th>Classe</th>
              {student && <th>Élève</th>}
            </tr>
          </thead>
          <tbody>
            {[...new Set([...evs.map((e) => e.id), ...pts.map((p) => p.id)])]
              .map((id) => ({ e: evalById.get(id), p: ptById.get(id) }))
              .sort((a, b) => (a.e?.date ?? a.p!.date).localeCompare(b.e?.date ?? b.p!.date))
              .map(({ e, p }) => {
                const info = e ?? p!;
                const k = kindOf(info.kind);
                return (
                  <tr key={info.id}>
                    <td>{frDate(info.date)}</td>
                    <td>{info.name}</td>
                    <td>{String(coefOf(info)).replace('.', ',')}</td>
                    <td>
                      {KIND_LABELS[k]}
                      {p && overlay?.ignored.has(p.id) ? ' (non compté)' : ''}
                    </td>
                    <td>{e ? fmt20(e.mean) : '—'}</td>
                    {student && <td>{p ? <b>{fmt20(p.note20)}</b> : '—'}</td>}
                  </tr>
                );
              })}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function Swatch({ children }: { children: ReactNode }) {
  return (
    <svg width={26} height={16} style={{ flex: 'none' }} aria-hidden>
      {children}
    </svg>
  );
}

function Legend({ student, forStudent }: { student: boolean; forStudent: boolean }) {
  const item = (sw: ReactNode, label: string) => (
    <span className="row small" style={{ gap: 4, flexWrap: 'nowrap' }}>
      <Swatch>{sw}</Swatch>
      {label}
    </span>
  );
  return (
    <div className="row" style={{ gap: '4px 16px', alignItems: 'center' }}>
      {item(
        <>
          <rect x={9} y={2} width={8} height={4} fill={C.bin} />
          <rect x={4} y={6} width={18} height={4} fill={C.bin} />
          <rect x={7} y={10} width={12} height={4} fill={C.bin} />
        </>,
        `Classe : élèves par tranche de ${BIN_WIDTH} point${BIN_WIDTH > 1 ? 's' : ''}`,
      )}
      {item(<line x1={1} x2={25} y1={8} y2={8} stroke={C.classMean} strokeWidth={2} strokeDasharray="6 4" />, 'Moyenne de la classe')}
      {student && (
        <>
          {item(
            <>
              <line x1={1} x2={25} y1={12} y2={4} stroke={C.line} strokeWidth={2} />
              <circle cx={13} cy={8} r={5} fill={C.disk} stroke={C.line} strokeWidth={1.5} />
            </>,
            forStudent ? 'Mes notes (taille = coefficient)' : 'Notes de l’élève (taille = coefficient)',
          )}
          {item(<line x1={1} x2={25} y1={8} y2={8} stroke={C.studentMean} strokeWidth={2} strokeDasharray="6 4" />, forStudent ? 'Ma moyenne' : 'Moyenne de l’élève')}
          {item(<circle cx={13} cy={8} r={5} fill={C.disk} stroke={C.line} strokeWidth={1.5} strokeDasharray="3 2" />, 'Bonus')}
          {item(<circle cx={13} cy={8} r={5} fill={C.ignored} stroke="#9a9a9a" strokeWidth={1.5} strokeDasharray="3 2" />, 'Bonus non compté')}
          {item(<circle cx={13} cy={8} r={5} fill="#fff" stroke={C.formative} strokeWidth={1.5} strokeDasharray="3 2" />, 'Formative')}
        </>
      )}
      <KindHelp forStudent={forStudent} />
    </div>
  );
}
